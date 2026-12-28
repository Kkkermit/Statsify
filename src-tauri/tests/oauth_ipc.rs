//! The sign-in listener with the arguments `desktopOAuthListen()` in `app/lib/platform.ts` sends, the
//! browser's side played over TCP.

mod common;

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use common::{app, call, Window};
use serde_json::{json, Value};
use tauri::Listener;

/// Start a sign-in; the port it answers with.
fn listen(window: &Window, port: u16, state: &str) -> u16 {
    let args = json!({ "port": port, "expectedState": state });
    let answer = call(window, "oauth_listen", args).unwrap();
    answer.as_u64().unwrap() as u16
}

fn cancel(window: &Window) {
    assert_eq!(call(window, "oauth_cancel", json!({})), Ok(Value::Null));
}

/// A free port, released for the listener to take.
fn free_port() -> u16 {
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    socket.local_addr().unwrap().port()
}

/// The browser following Spotify's redirect: the response's status code.
fn redirect(port: u16, query: &str) -> u16 {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let request = format!("GET /callback?{query} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n");
    stream.write_all(request.as_bytes()).unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).unwrap();
    response.split(' ').nth(1).unwrap().parse().unwrap()
}

#[test]
fn the_genuine_redirect_reaches_the_ui_as_an_event() {
    let (app, window) = app();
    let (sender, callbacks) = mpsc::channel();
    app.listen_any("oauth-callback", move |event| {
        let payload: Value = serde_json::from_str(event.payload()).unwrap();
        let url = payload["url"].as_str().unwrap().to_string();
        sender.send(url).unwrap();
    });
    let port = listen(&window, free_port(), "first");
    // A sign-in started while one is pending (the page reloaded, say) gets the same listener.
    assert_eq!(listen(&window, port, "second"), port);
    assert_eq!(redirect(port, "code=old&state=first"), 400);
    assert_eq!(redirect(port, "code=abc&state=second"), 200);
    assert_eq!(
        callbacks.recv_timeout(Duration::from_secs(5)).unwrap(),
        format!("http://127.0.0.1:{port}/callback?code=abc&state=second")
    );
    // The port is free again for the next sign-in.
    assert_eq!(listen(&window, port, "third"), port);
    cancel(&window);
}

#[test]
fn cancelling_frees_the_port_at_once() {
    let (_app, window) = app();
    let port = listen(&window, free_port(), "s3cret");
    cancel(&window);
    let started = Instant::now();
    assert_eq!(listen(&window, port, "again"), port);
    assert!(started.elapsed() < Duration::from_millis(500));
    cancel(&window);
    // With nothing running.
    cancel(&window);
}

#[test]
fn a_port_in_use_is_a_readable_error() {
    let (_app, window) = app();
    let busy = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = busy.local_addr().unwrap().port();
    let args = json!({ "port": port, "expectedState": "s" });
    let err = call(&window, "oauth_listen", args).unwrap_err();
    assert!(err.contains("Is another app using that port?"), "{err}");
}
