//! The sign-in listener. Spotify takes only `https://` and loopback-IP redirect URIs, and the desktop
//! WebView's own origin is neither, so the consent page opens in the user's browser and this listens
//! on `127.0.0.1:<port>/callback` for the redirect.
//!
//! - Only `GET /callback` with a loopback `Host` and the `state` of the sign-in in progress is
//!   accepted. Anything else gets an error page and the wait goes on, so a stray or hostile request
//!   can't end a sign-in.
//! - Each connection has its own thread, sends one request of at most `MAX_HEAD` bytes within
//!   `HEAD_TIMEOUT`, and its body is never read.
//! - The listener closes after the genuine callback, or five minutes after the latest sign-in began:
//!   one started while another is pending takes over the running listener.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::lock::lock;

const DONE_PAGE: &str = include_str!("../assets/oauth-done.html");
const BAD_REQUEST_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Statsify</title><p style=\"font-family:system-ui;padding:2rem\">This sign-in link doesn't match the sign-in in progress. Return to Statsify and try again.</p>";
const LISTEN_TIMEOUT: Duration = Duration::from_secs(300);
/// How long to try for a port in use: a cancelled listener lets go of its port a moment later.
const BIND_RETRY: Duration = Duration::from_secs(1);
/// Most bytes a request's line and headers may take. The genuine redirect is well under 2 KB.
const MAX_HEAD: usize = 8 * 1024;
/// How long a connection has to send them. Browsers also open connections they never use.
const HEAD_TIMEOUT: Duration = Duration::from_secs(10);
/// How long sending an answer, and waiting for the client to close afterwards, may take.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(2);
/// Connections answered at once; more are closed straight away.
const MAX_CONNECTIONS: usize = 64;

/// The sign-in a listener waits for. A new sign-in while one is pending replaces it.
struct Target {
    state: String,
    deadline: Instant,
    /// The callback arrived, or the wait was cancelled or timed out. Whoever sets this sends the
    /// listener its `Event` before letting go of the lock.
    finished: bool,
}

impl Target {
    fn new(state: String) -> Self {
        Self {
            state,
            deadline: Instant::now() + LISTEN_TIMEOUT,
            finished: false,
        }
    }

    /// Hold the lock until you have acted on the answer, or a listener that is stopping could be
    /// given a new sign-in.
    fn is_waiting(&self) -> bool {
        !self.finished && Instant::now() < self.deadline
    }
}

/// What ends a listener's wait, besides its deadline.
enum Event {
    /// The callback's URL.
    Callback(String),
    Cancel,
}

struct Listener {
    port: u16,
    target: Arc<Mutex<Target>>,
    events: Sender<Event>,
}

#[derive(Default)]
pub struct OAuthState {
    active: Mutex<Option<Listener>>,
}

impl OAuthState {
    fn cancel_running(&self) {
        if let Some(listener) = lock(&self.active).take() {
            let mut target = lock(&listener.target);
            if !target.finished {
                target.finished = true;
                let _ = listener.events.send(Event::Cancel);
            }
        }
    }
}

#[derive(Clone, serde::Serialize)]
struct CallbackPayload {
    url: String,
}

fn hex_digit(byte: Option<&u8>) -> Option<u8> {
    byte.and_then(|b| char::from(*b).to_digit(16))
        .map(|d| d as u8)
}

/// Decode `%XX` escapes and `+` (a space in query strings). Malformed escapes are kept as-is.
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match (
            bytes[i],
            hex_digit(bytes.get(i + 1)),
            hex_digit(bytes.get(i + 2)),
        ) {
            (b'%', Some(high), Some(low)) => {
                out.push(high << 4 | low);
                i += 3;
            }
            (b'+', ..) => {
                out.push(b' ');
                i += 1;
            }
            (b, ..) => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Value of `name` in the query string of `path` (percent-decoded).
fn query_param(path: &str, name: &str) -> Option<String> {
    let query = path.split_once('?')?.1;
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (percent_decode(key) == name).then(|| percent_decode(value))
    })
}

#[derive(Debug, PartialEq, Eq)]
struct Request<'a> {
    method: &'a str,
    target: &'a str,
    /// None without exactly one `Host` header.
    host: Option<&'a str>,
}

/// Parse a request's line and headers; None if they aren't HTTP/1.x.
fn parse_head(head: &str) -> Option<Request<'_>> {
    let mut lines = head.split("\r\n");
    let mut parts = lines.next()?.split(' ');
    let (method, target, version) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || !matches!(version, "HTTP/1.0" | "HTTP/1.1") {
        return None;
    }
    let mut hosts = Vec::new();
    for line in lines {
        let (name, value) = line.split_once(':')?;
        if name.eq_ignore_ascii_case("host") {
            hosts.push(value.trim_matches([' ', '\t']));
        }
    }
    Some(Request {
        method,
        target,
        host: match hosts[..] {
            [host] => Some(host),
            _ => None,
        },
    })
}

fn is_expected_callback(request: &Request, port: u16, expected_state: &str) -> bool {
    let path = request.target.split('?').next().unwrap_or("");
    // DNS rebinding: a page that points its own name at 127.0.0.1 sends that name here.
    let host_ok = request.host == Some(format!("127.0.0.1:{port}").as_str());
    request.method == "GET"
        && path == "/callback"
        && host_ok
        && request.target.bytes().all(|b| b.is_ascii_graphic())
        && !expected_state.is_empty()
        && query_param(request.target, "state").as_deref() == Some(expected_state)
}

#[derive(Debug, PartialEq, Eq)]
enum HeadError {
    /// Closed, failed or out of time before the headers ended: there is nobody to answer.
    Gone,
    TooLarge,
    NotText,
}

/// Read a request's line and headers, up to the blank line that ends them.
fn read_head(stream: &mut TcpStream) -> Result<String, HeadError> {
    const END: &[u8] = b"\r\n\r\n";
    let deadline = Instant::now() + HEAD_TIMEOUT;
    let mut head = Vec::with_capacity(1024);
    let mut chunk = [0; 1024];
    loop {
        let room = (MAX_HEAD + END.len() - head.len()).min(chunk.len());
        if room == 0 {
            return Err(HeadError::TooLarge);
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() || stream.set_read_timeout(Some(left)).is_err() {
            return Err(HeadError::Gone);
        }
        let read = match stream.read(&mut chunk[..room]) {
            Ok(0) | Err(_) => return Err(HeadError::Gone),
            Ok(read) => read,
        };
        // The blank line may straddle two reads.
        let from = head.len().saturating_sub(END.len() - 1);
        head.extend_from_slice(&chunk[..read]);
        if let Some(end) = head[from..].windows(END.len()).position(|w| w == END) {
            head.truncate(from + end);
            return String::from_utf8(head).map_err(|_| HeadError::NotText);
        }
    }
}

fn respond(mut stream: TcpStream, status: u16, page: &str) {
    let reason = match status {
        200 => "OK",
        404 => "Not Found",
        431 => "Request Header Fields Too Large",
        _ => "Bad Request",
    };
    // no-store: the callback's address holds a sign-in code.
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
         X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        page.len()
    );
    let _ = stream.set_write_timeout(Some(CLOSE_TIMEOUT));
    let sent = stream
        .write_all(head.as_bytes())
        .and_then(|()| stream.write_all(page.as_bytes()))
        .and_then(|()| stream.shutdown(Shutdown::Write));
    if sent.is_err() {
        return;
    }
    // Closing a socket with unread input resets the connection and can lose the answer, so read
    // what is left until the client closes.
    let _ = stream.set_read_timeout(Some(CLOSE_TIMEOUT));
    let deadline = Instant::now() + CLOSE_TIMEOUT;
    let mut sink = [0; 1024];
    while Instant::now() < deadline && matches!(stream.read(&mut sink), Ok(n) if n > 0) {}
}

/// Answer one connection. The genuine callback finishes the target and is sent on `events`.
fn handle(mut stream: TcpStream, port: u16, target: &Mutex<Target>, events: &Sender<Event>) {
    let (status, page) = match read_head(&mut stream) {
        Err(HeadError::Gone) => return,
        Err(HeadError::TooLarge) => (431, BAD_REQUEST_PAGE),
        Err(HeadError::NotText) => (400, BAD_REQUEST_PAGE),
        Ok(head) => match parse_head(&head) {
            None => (400, BAD_REQUEST_PAGE),
            Some(request) => {
                let mut target = lock(target);
                if target.is_waiting() && is_expected_callback(&request, port, &target.state) {
                    target.finished = true;
                    let url = format!("http://127.0.0.1:{port}{}", request.target);
                    let _ = events.send(Event::Callback(url));
                    drop(target);
                    (200, DONE_PAGE)
                } else if request.target.starts_with("/callback") {
                    (400, BAD_REQUEST_PAGE)
                } else {
                    (404, BAD_REQUEST_PAGE)
                }
            }
        },
    };
    respond(stream, status, page);
}

/// One of the MAX_CONNECTIONS being answered, until it is dropped.
struct Slot(Arc<AtomicUsize>);

impl Slot {
    fn take(busy: &Arc<AtomicUsize>) -> Option<Slot> {
        let slot = Slot(busy.clone());
        (busy.fetch_add(1, Ordering::SeqCst) < MAX_CONNECTIONS).then_some(slot)
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Accept connections until `stop` is set.
fn accept(
    socket: TcpListener,
    port: u16,
    target: Arc<Mutex<Target>>,
    events: Sender<Event>,
    stop: Arc<AtomicBool>,
) {
    let busy = Arc::new(AtomicUsize::new(0));
    for stream in socket.incoming() {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        let Ok(stream) = stream else {
            // Out of file handles, say: don't spin.
            thread::sleep(Duration::from_millis(50));
            continue;
        };
        let Some(slot) = Slot::take(&busy) else {
            continue;
        };
        let (target, events) = (target.clone(), events.clone());
        // If no thread can be started, the closure drops the connection and its slot.
        let _ = thread::Builder::new()
            .name("sign-in request".into())
            .spawn(move || {
                handle(stream, port, &target, &events);
                drop(slot);
            });
    }
}

/// Wait for the callback (its URL), a cancel, or the target's deadline.
fn wait(events: &Receiver<Event>, target: &Mutex<Target>) -> Option<String> {
    loop {
        let left = {
            let mut target = lock(target);
            if target.finished {
                // Its event is already queued.
                None
            } else {
                let left = target.deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    target.finished = true;
                    return None;
                }
                Some(left)
            }
        };
        let event = match left {
            Some(left) => events.recv_timeout(left),
            None => events.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match event {
            Ok(Event::Callback(url)) => return Some(url),
            Ok(Event::Cancel) | Err(RecvTimeoutError::Disconnected) => return None,
            // A new sign-in may have moved the deadline: look again.
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}

/// Answer requests until the genuine callback (whose URL is returned), a cancel or the deadline.
/// The port is free again when this returns.
fn serve(
    socket: TcpListener,
    port: u16,
    target: &Arc<Mutex<Target>>,
    events: (Sender<Event>, Receiver<Event>),
) -> Option<String> {
    let (sender, receiver) = events;
    let stop = Arc::new(AtomicBool::new(false));
    let acceptor = {
        let (target, stop) = (target.clone(), stop.clone());
        thread::Builder::new()
            .name("sign-in listener".into())
            .spawn(move || accept(socket, port, target, sender, stop))
    };
    let callback = match &acceptor {
        Ok(_) => wait(&receiver, target),
        Err(_) => None,
    };
    lock(target).finished = true;
    let Ok(acceptor) = acceptor else {
        return None;
    };
    stop.store(true, Ordering::SeqCst);
    // `accept` sleeps until a connection comes, so make one for it to see `stop`.
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    if TcpStream::connect_timeout(&address, CLOSE_TIMEOUT).is_ok() {
        let _ = acceptor.join();
    }
    callback
}

fn bind(port: u16) -> Result<TcpListener, String> {
    let deadline = Instant::now() + BIND_RETRY;
    loop {
        match TcpListener::bind((Ipv4Addr::LOCALHOST, port)) {
            Ok(socket) => return Ok(socket),
            Err(_) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            Err(err) => {
                return Err(format!(
                    "Could not open the sign-in listener on 127.0.0.1:{port}. Is another app using that port? ({err})"
                ))
            }
        }
    }
}

/// Give the running listener a new sign-in to wait for. Returns its port, or None when no listener is
/// waiting.
fn retarget(active: &Option<Listener>, expected_state: &str) -> Option<u16> {
    let listener = active.as_ref()?;
    let mut target = lock(&listener.target);
    if !target.is_waiting() {
        return None;
    }
    *target = Target::new(expected_state.to_string());
    Some(listener.port)
}

fn listen<R: Runtime>(app: AppHandle<R>, port: u16, expected_state: String) -> Result<u16, String> {
    let state = app.state::<OAuthState>();
    // Held until the new listener is registered, so that two quick sign-ins can't both bind and a
    // cancel sent meanwhile stops this one.
    let mut active = lock(&state.active);

    if let Some(port) = retarget(&active, &expected_state) {
        return Ok(port);
    }

    let socket = bind(port)?;
    let port = socket
        .local_addr()
        .map_err(|e| format!("Could not open the sign-in listener: {e}"))?
        .port();
    let target = Arc::new(Mutex::new(Target::new(expected_state)));
    let (sender, receiver) = mpsc::channel();
    let listener = Listener {
        port,
        target: target.clone(),
        events: sender.clone(),
    };
    let app_handle = app.clone();
    thread::Builder::new()
        .name("sign-in".into())
        .spawn(move || {
            let callback = serve(socket, port, &target, (sender, receiver));
            if let Some(url) = callback {
                let _ = app_handle.emit("oauth-callback", CallbackPayload { url });
                crate::show_main_window(&app_handle);
            }
            // Locked only once the port is free: a new sign-in may hold the lock while it binds.
            let state = app_handle.state::<OAuthState>();
            let mut active = lock(&state.active);
            if active
                .as_ref()
                .is_some_and(|l| Arc::ptr_eq(&l.target, &target))
            {
                *active = None;
            }
        })
        .map_err(|e| format!("Could not start the sign-in listener: {e}"))?;
    *active = Some(listener);
    Ok(port)
}

/// Start listening for the redirect with `expected_state`; returns the port. On a worker thread,
/// because binding may wait for a listener that was just cancelled.
#[tauri::command]
pub async fn oauth_listen<R: Runtime>(
    app: AppHandle<R>,
    port: u16,
    expected_state: String,
) -> Result<u16, String> {
    tauri::async_runtime::spawn_blocking(move || listen(app, port, expected_state))
        .await
        .map_err(|e| format!("Sign-in listener failed: {e}"))?
}

/// Stop a pending listener. On a worker thread, because it waits for a sign-in that is still binding
/// its port.
#[tauri::command]
pub async fn oauth_cancel<R: Runtime>(app: AppHandle<R>) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        app.state::<OAuthState>().cancel_running();
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_decodes_query_params() {
        let path = "/callback?code=abc%2Fdef&state=xyz%7E1&empty=";
        assert_eq!(query_param(path, "code").as_deref(), Some("abc/def"));
        assert_eq!(query_param(path, "state").as_deref(), Some("xyz~1"));
        assert_eq!(query_param(path, "empty").as_deref(), Some(""));
        assert_eq!(query_param(path, "missing"), None);
        assert_eq!(query_param("/callback", "state"), None);
    }

    #[test]
    fn percent_decoding_is_lenient() {
        assert_eq!(percent_decode("a%2"), "a%2");
        assert_eq!(percent_decode("%zz"), "%zz");
        assert_eq!(percent_decode("a+b"), "a b");
        assert_eq!(percent_decode("%41%62"), "Ab");
    }

    #[test]
    fn percent_decoding_only_takes_hex_digits() {
        // `u8::from_str_radix` would take the sign and decode this to 0x05.
        assert_eq!(percent_decode("%+5"), "% 5");
        assert_eq!(percent_decode("%-1x"), "%-1x");
        assert_eq!(percent_decode("%é"), "%é");
    }

    #[test]
    fn reads_the_request_line_and_the_one_host_header() {
        let request = |method, target, host| Request {
            method,
            target,
            host,
        };
        assert_eq!(
            parse_head("GET /callback?state=s HTTP/1.1\r\nhost:  127.0.0.1:1 \r\nAccept: */*"),
            Some(request("GET", "/callback?state=s", Some("127.0.0.1:1")))
        );
        assert_eq!(
            parse_head("GET / HTTP/1.0"),
            Some(request("GET", "/", None))
        );
        assert_eq!(
            parse_head("GET / HTTP/1.1\r\nHost: a\r\nHost: b"),
            Some(request("GET", "/", None)),
            "two Host headers are as good as none"
        );
        for bad in [
            "",
            "GET",
            "GET /",
            "GET / HTTP/2.0",
            "GET / HTTP/1.1 extra",
            "GET  / HTTP/1.1",
            "GET / HTTP/1.1\r\nno colon here",
        ] {
            assert_eq!(parse_head(bad), None, "{bad:?}");
        }
    }

    struct Running {
        port: u16,
        target: Arc<Mutex<Target>>,
        events: Sender<Event>,
        handle: thread::JoinHandle<Option<String>>,
    }

    impl Running {
        fn listener(&self) -> Listener {
            Listener {
                port: self.port,
                target: self.target.clone(),
                events: self.events.clone(),
            }
        }
    }

    /// A listener on a free port, serving on its own thread.
    fn start(expected_state: &str, timeout: Duration) -> Running {
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = socket.local_addr().unwrap().port();
        let target = Arc::new(Mutex::new(Target {
            state: expected_state.to_string(),
            deadline: Instant::now() + timeout,
            finished: false,
        }));
        let (sender, receiver) = mpsc::channel();
        let (shared, events) = (target.clone(), sender.clone());
        let handle = thread::spawn(move || serve(socket, port, &shared, (events, receiver)));
        Running {
            port,
            target,
            events: sender,
            handle,
        }
    }

    /// The status code raw bytes are answered with; None if the connection is just closed.
    fn answer(port: u16, request: &[u8]) -> Option<u16> {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(15)))
            .unwrap();
        stream.write_all(request).unwrap();
        let mut response = Vec::new();
        let _ = stream.read_to_end(&mut response);
        String::from_utf8_lossy(&response)
            .split(' ')
            .nth(1)
            .and_then(|code| code.parse().ok())
    }

    fn status_of(port: u16, request: &str) -> u16 {
        answer(port, request.as_bytes()).expect("the listener answers with a status line")
    }

    fn get(port: u16, path: &str, host: &str) -> u16 {
        status_of(
            port,
            &format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"),
        )
    }

    #[test]
    fn only_the_genuine_callback_completes_sign_in() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let host = format!("127.0.0.1:{port}");
        // Wrong state, another path, a rebinding page's Host, a POST: refused, still waiting.
        assert_eq!(get(port, "/callback?code=c&state=guess", &host), 400);
        assert_eq!(get(port, "/callback?code=c", &host), 400);
        assert_eq!(get(port, "/favicon.ico", &host), 404);
        assert_eq!(
            get(
                port,
                "/callback?code=c&state=s3cret",
                &format!("evil.example:{port}")
            ),
            400
        );
        assert_eq!(
            status_of(
                port,
                &format!(
                    "POST /callback?code=c&state=s3cret HTTP/1.1\r\nHost: {host}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                ),
            ),
            400
        );
        assert!(!running.handle.is_finished(), "a bad request ended sign-in");

        let mut done = TcpStream::connect(("127.0.0.1", port)).unwrap();
        done.write_all(
            format!("GET /callback?code=abc&state=s3cret HTTP/1.1\r\nHost: {host}\r\n\r\n")
                .as_bytes(),
        )
        .unwrap();
        let mut page = String::new();
        done.read_to_string(&mut page).unwrap();
        assert!(
            page.starts_with("HTTP/1.1 200 OK\r\n"),
            "the callback wasn't answered with 200 OK"
        );
        assert!(
            page.contains("\r\nCache-Control: no-store\r\n"),
            "the sign-in page can be cached"
        );
        assert!(page.ends_with(DONE_PAGE));
        let url = running.handle.join().unwrap();
        assert_eq!(
            url.as_deref(),
            Some(format!("http://127.0.0.1:{port}/callback?code=abc&state=s3cret").as_str())
        );
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    }

    #[test]
    fn malformed_requests_are_refused_and_the_wait_goes_on() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let good = "/callback?code=c&state=s3cret";
        let host = format!("127.0.0.1:{port}");
        let line = format!("GET {good} HTTP/1.1\r\n");
        for (request, status) in [
            (b"\r\n\r\n".to_vec(), 400),
            (b"hello\r\n\r\n".to_vec(), 400),
            (
                format!("GET {good} HTTP/2.0\r\nHost: {host}\r\n\r\n").into_bytes(),
                400,
            ),
            // No Host, two of them, the request in a proxy's form.
            (format!("{line}\r\n").into_bytes(), 400),
            (
                format!("{line}Host: {host}\r\nHost: {host}\r\n\r\n").into_bytes(),
                400,
            ),
            (
                format!("GET http://{host}{good} HTTP/1.1\r\nHost: {host}\r\n\r\n").into_bytes(),
                404,
            ),
            // Not text.
            (
                [
                    line.as_bytes(),
                    &b"Host: \xff"[..],
                    host.as_bytes(),
                    &b"\r\n\r\n"[..],
                ]
                .concat(),
                400,
            ),
            (
                [
                    &b"GET /callback\xff?state=s3cret HTTP/1.1\r\nHost: "[..],
                    host.as_bytes(),
                    &b"\r\n\r\n"[..],
                ]
                .concat(),
                400,
            ),
        ] {
            assert_eq!(
                answer(port, &request),
                Some(status),
                "{}",
                String::from_utf8_lossy(&request)
            );
        }
        // Header names are case-insensitive.
        assert_eq!(
            status_of(
                port,
                &format!("GET {good} HTTP/1.1\r\nhOsT: {host}\r\nConnection: close\r\n\r\n")
            ),
            200
        );
        assert!(running.handle.join().unwrap().is_some());
    }

    #[test]
    fn a_request_announcing_a_huge_body_neither_crashes_nor_blocks_the_listener() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let host = format!("127.0.0.1:{port}");
        let mut hostile = TcpStream::connect(("127.0.0.1", port)).unwrap();
        hostile
            .write_all(
                format!(
                    "POST /callback HTTP/1.1\r\nHost: {host}\r\nContent-Length: 99999999999999\r\n\r\n"
                )
                .as_bytes(),
            )
            .unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(get(port, "/callback?code=abc&state=s3cret", &host), 200);
        assert!(running.handle.join().unwrap().is_some());
        drop(hostile);
    }

    #[test]
    fn slow_connections_do_not_hold_up_the_callback() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let host = format!("127.0.0.1:{port}");
        let idle: Vec<TcpStream> = (0..10)
            .map(|_| TcpStream::connect(("127.0.0.1", port)).unwrap())
            .collect();
        let mut trickle = TcpStream::connect(("127.0.0.1", port)).unwrap();
        trickle.write_all(b"GET /callback?st").unwrap();
        let started = Instant::now();
        assert_eq!(get(port, "/callback?code=abc&state=s3cret", &host), 200);
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(running.handle.join().unwrap().is_some());
        drop((idle, trickle));
    }

    #[test]
    fn a_request_sent_in_pieces_is_read_whole() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(15)))
            .unwrap();
        let request = format!(
            "GET /callback?code=abc&state=s3cret HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"
        );
        // The blank line that ends it is split between two pieces.
        let (head, last) = request.split_at(request.len() - 3);
        for piece in [&head[..10], &head[10..], last] {
            stream.write_all(piece.as_bytes()).unwrap();
            stream.flush().unwrap();
            std::thread::sleep(Duration::from_millis(150));
        }
        let mut page = String::new();
        stream.read_to_string(&mut page).unwrap();
        assert!(
            page.starts_with("HTTP/1.1 200 OK\r\n"),
            "a callback sent in pieces wasn't answered with 200 OK"
        );
        assert!(running.handle.join().unwrap().is_some());
    }

    #[test]
    fn an_oversized_request_is_refused_and_the_wait_goes_on() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let host = format!("127.0.0.1:{port}");
        // The genuine callback, padded to `pad` bytes over the limit.
        let padded = |pad: usize| {
            let start = "GET /callback?code=abc&state=s3cret&pad=";
            let end = format!(" HTTP/1.1\r\nHost: {host}");
            let fill = (MAX_HEAD + pad) - start.len() - end.len();
            format!("{start}{}{end}\r\n\r\n", "a".repeat(fill))
        };
        assert_eq!(status_of(port, &padded(1)), 431);
        let endless_header = format!("GET /x HTTP/1.1\r\nX-Pad: {}", "a".repeat(64 * 1024));
        assert_eq!(status_of(port, &endless_header), 431);
        assert!(!running.handle.is_finished());
        assert_eq!(status_of(port, &padded(0)), 200, "the limit itself is fine");
        assert!(running.handle.join().unwrap().is_some());
    }

    #[test]
    fn many_connections_at_once_are_all_answered() {
        let running = start("s3cret", Duration::from_secs(30));
        let port = running.port;
        let host = format!("127.0.0.1:{port}");
        let clients: Vec<_> = (0..40)
            .map(|i| {
                let host = host.clone();
                thread::spawn(move || get(port, &format!("/page{i}"), &host))
            })
            .collect();
        for client in clients {
            assert_eq!(client.join().unwrap(), 404);
        }
        assert_eq!(get(port, "/callback?code=abc&state=s3cret", &host), 200);
        assert!(running.handle.join().unwrap().is_some());
    }

    #[test]
    fn a_cancelled_listener_stops_at_once_and_frees_its_port() {
        let running = start("s3cret", Duration::from_secs(30));
        let state = OAuthState::default();
        *lock(&state.active) = Some(running.listener());
        let started = Instant::now();
        state.cancel_running();
        assert_eq!(running.handle.join().unwrap(), None);
        assert!(
            started.elapsed() < Duration::from_millis(500),
            "cancelling took {:?}",
            started.elapsed()
        );
        assert!(lock(&state.active).is_none());
        TcpListener::bind(("127.0.0.1", running.port)).expect("the port is free again");
        // Cancelling again, or with nothing running, does nothing.
        state.cancel_running();
    }

    #[test]
    fn a_listener_gives_up_at_its_deadline() {
        let running = start("s3cret", Duration::from_millis(300));
        let started = Instant::now();
        assert_eq!(running.handle.join().unwrap(), None);
        assert!(started.elapsed() < Duration::from_secs(1));
        TcpListener::bind(("127.0.0.1", running.port)).expect("the port is free again");
    }

    #[test]
    fn a_retargeted_listener_waits_the_full_time_for_the_new_sign_in() {
        let running = start("first", Duration::from_millis(300));
        let active = Some(running.listener());
        assert_eq!(retarget(&active, "second"), Some(running.port));
        // Past the first sign-in's deadline.
        std::thread::sleep(Duration::from_millis(600));
        assert!(
            !running.handle.is_finished(),
            "the new sign-in got the old one's time"
        );
        let host = format!("127.0.0.1:{}", running.port);
        assert_eq!(
            get(running.port, "/callback?code=c&state=first", &host),
            400
        );
        assert_eq!(
            get(running.port, "/callback?code=c&state=second", &host),
            200
        );
        assert!(running.handle.join().unwrap().is_some());

        let stopped = start("s3cret", Duration::from_secs(30));
        let state = OAuthState::default();
        *lock(&state.active) = Some(stopped.listener());
        let kept = Some(stopped.listener());
        state.cancel_running();
        assert_eq!(retarget(&kept, "next"), None);
        assert_eq!(retarget(&None, "next"), None);
        stopped.handle.join().unwrap();
    }

    /// A listener stays registered for a moment after its wait ends. Given a new sign-in then, it
    /// would leave it waiting on a closed port.
    #[test]
    fn a_listener_that_stopped_waiting_is_never_retargeted() {
        let timed_out = start("first", Duration::from_millis(100));
        let registered = Some(timed_out.listener());
        timed_out.handle.join().unwrap();
        assert_eq!(retarget(&registered, "second"), None);

        let answered = start("first", Duration::from_secs(30));
        let registered = Some(answered.listener());
        let host = format!("127.0.0.1:{}", answered.port);
        assert_eq!(
            get(answered.port, "/callback?code=c&state=first", &host),
            200
        );
        assert_eq!(retarget(&registered, "second"), None);
        answered.handle.join().unwrap();
    }

    #[test]
    fn a_port_in_use_is_a_readable_error() {
        let busy = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = busy.local_addr().unwrap().port();
        let started = Instant::now();
        let err = bind(port).expect_err("the port is taken");
        assert!(err.contains("Is another app using that port?"), "{err}");
        assert!(started.elapsed() >= BIND_RETRY);
    }
}
