//! Updating the app in place. `update_check` reads `latest.json` from the project's latest GitHub
//! release, `update_download` fetches that release's file for this copy of the app, and
//! `update_install` puts it in place and restarts.
//!
//! Two things protect a download: its signature must match the public key built into the app
//! (`plugins.updater` in tauri.conf.json), and that signature must name the version announced, so
//! an altered `latest.json` can't pass off an old release as a new one. Without a public key the
//! app only says that a version is out, and the UI leads to the download.
//!
//! The UI gets these commands, not the plugin's own: none of them takes an argument, so a page can
//! never say where an update comes from or what signs it.

use std::path::Path;
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::utils::config::BundleType;
use tauri::utils::platform::bundle_type;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};
use tauri_plugin_window_state::AppHandleExt;

use crate::history::HistoryDb;
use crate::lock::lock;
#[cfg(target_os = "linux")]
use crate::whole_file;

/// The whole of `latest.json`, a few kilobytes, has to arrive within this.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
/// A download that sends nothing for this long has stopped.
const STALLED: Duration = Duration::from_secs(30);
/// Chunks arrive by the thousand: the UI hears of them this often at most.
const PROGRESS_EVERY: Duration = Duration::from_millis(100);

/// What the UI is told when a download was stopped with `update_cancel`.
const CANCELLED: &str = "cancelled";
const UNREACHABLE: &str = "Couldn't reach GitHub. Check your connection and try again.";

/// How this copy of the app gets a new version.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Method {
    /// Statsify replaces itself.
    Install,
    /// The same once the user has moved it to a folder it can be replaced in (macOS).
    Move,
    /// The user downloads it: packages belong to the package manager, a portable copy to nobody.
    Download,
}

/// Which way fits a copy from this kind of installer, running from `exe`.
fn method_for(bundle: Option<BundleType>, exe: &Path, in_appimage: bool) -> Method {
    match bundle {
        Some(BundleType::Nsis | BundleType::Msi) => Method::Install,
        Some(BundleType::AppImage) if in_appimage => Method::Install,
        Some(BundleType::App | BundleType::Dmg) => {
            // An app opened straight from the disk image runs from a read-only volume, and one
            // opened where it was downloaded from a random folder macOS makes for it.
            let path = exe.to_string_lossy();
            if path.starts_with("/Volumes/") || path.contains("/AppTranslocation/") {
                Method::Move
            } else {
                Method::Install
            }
        }
        _ => Method::Download,
    }
}

fn method() -> Method {
    let exe = std::env::current_exe().unwrap_or_default();
    let appdir = std::env::var_os("APPDIR").filter(|_| std::env::var_os("APPIMAGE").is_some());
    let in_appimage = appdir.is_some_and(|dir| runs_from(&exe, Path::new(&dir)));
    method_for(bundle_type(), &exe, in_appimage)
}

/// Whether `exe` is inside `appdir`, where its AppImage is opened. An app started by another app's
/// AppImage inherits that one's variables, and would replace that app instead of itself.
fn runs_from(exe: &Path, appdir: &Path) -> bool {
    appdir.canonicalize().is_ok_and(|dir| exe.starts_with(dir))
}

/// Whether the app was built with the public key that updates are checked against.
fn has_key<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config.get("pubkey")?.as_str())
        .is_some_and(|key| !key.is_empty())
}

/// The latest release, as the UI shows it.
#[derive(Debug, Serialize)]
pub struct Release {
    version: String,
    newer: bool,
    notes: Option<String>,
    /// When it came out (ms since 1970).
    published: Option<i64>,
    method: Method,
}

#[derive(Default)]
struct Progress {
    /// What the last check found, when this copy can install it.
    update: Option<Update>,
    /// Counts downloads, so one that was stopped can't pass for the one after it.
    download: u64,
    /// Ends the download that is running.
    stop: Option<Box<dyn FnOnce() + Send>>,
    /// Downloaded and verified, waiting for `update_install`.
    package: Option<(Update, Vec<u8>)>,
}

#[derive(Default)]
pub struct Updates {
    progress: Mutex<Progress>,
    /// Held while the app's own file is being replaced.
    replacing: Mutex<()>,
}

impl Updates {
    /// End the download that is running and drop what was downloaded. The next one's number.
    fn stop_download(&self) -> u64 {
        let mut progress = lock(&self.progress);
        progress.download += 1;
        progress.package = None;
        if let Some(stop) = progress.stop.take() {
            stop();
        }
        progress.download
    }

    /// Wait for a replacement under way: quitting halfway through would lose the update, and leave
    /// a part of it beside the AppImage.
    pub fn finish_replacing(&self) {
        drop(lock(&self.replacing));
    }
}

/// What to tell the user about a failed check or installation.
fn explain(err: &Error) -> String {
    match err {
        Error::Reqwest(err) if !err.is_decode() => UNREACHABLE.into(),
        Error::Reqwest(_) | Error::Serialization(_) | Error::ReleaseNotFound => {
            "GitHub didn't say what the latest version is. Try again later.".into()
        }
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => {
            "The download isn't signed by Statsify's maker, so it wasn't installed.".into()
        }
        _ => format!("Statsify couldn't replace its own files ({err})."),
    }
}

/// The same for a failed download.
fn explain_download(err: &Error) -> String {
    match err {
        Error::Reqwest(err) if err.is_body() || err.is_decode() => {
            "The download was cut short. Check your connection and try again.".into()
        }
        Error::Network(_) => "GitHub didn't send the update. Try again later.".into(),
        _ => explain(err),
    }
}

async fn check<R: Runtime>(app: &AppHandle<R>, method: Method) -> Result<Release, String> {
    // The plugin has no answer for a copy it has no file for, or for one that is up to date; its
    // version check sees the release either way.
    let latest = Arc::new(Mutex::new(None));
    let seen = latest.clone();
    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .configure_client(|client| client.read_timeout(STALLED))
        .version_comparator(move |current, release| {
            let newer = release.version > current;
            *lock(&seen) = Some((release, newer));
            newer
        })
        .build()
        .map_err(|err| explain(&err))?;
    let found = match updater.check().await {
        Ok(found) => found,
        Err(Error::TargetNotFound(_) | Error::TargetsNotFound(_)) => None,
        Err(err) => return Err(explain(&err)),
    };
    let Some((release, newer)) = lock(&latest).take() else {
        return Err(explain(&Error::ReleaseNotFound));
    };
    let installable = found.is_some() && has_key(app);
    let method = if installable {
        method
    } else {
        Method::Download
    };
    let updates = app.state::<Updates>();
    lock(&updates.progress).update = found.filter(|_| method == Method::Install);
    Ok(Release {
        version: release.version.to_string(),
        newer,
        notes: release.notes,
        published: release.pub_date.map(|date| date.unix_timestamp() * 1000),
        method,
    })
}

/// What the latest release is, and how this copy can get it.
#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>) -> Result<Release, String> {
    check(&app, method()).await
}

#[derive(Clone, Serialize)]
struct Received {
    received: usize,
    total: Option<u64>,
}

/// Download the release the last check found and verify it. `update-progress` events say how far
/// it is; the first comes once `update_cancel` can stop it.
#[tauri::command]
pub async fn update_download<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let number = updates.stop_download();
    let Some(update) = lock(&updates.progress).update.clone() else {
        return Err("There's no update to download. Check again.".into());
    };
    let (emitter, source) = (app.clone(), update.clone());
    let running = tauri::async_runtime::spawn(async move {
        let mut received = 0;
        let mut told = Instant::now();
        let on_chunk = |length: usize, total: Option<u64>| {
            received += length;
            if told.elapsed() >= PROGRESS_EVERY || total == u64::try_from(received).ok() {
                told = Instant::now();
                let _ = emitter.emit("update-progress", Received { received, total });
            }
        };
        source.download(on_chunk, || ()).await
    });
    let handle = running.inner().abort_handle();
    {
        let mut progress = lock(&updates.progress);
        if progress.download != number {
            handle.abort();
            return Err(CANCELLED.into());
        }
        progress.stop = Some(Box::new(move || handle.abort()));
    }
    let start = Received {
        received: 0,
        total: None,
    };
    let _ = app.emit("update-progress", start);

    let result = running.await;
    let mut progress = lock(&updates.progress);
    if progress.download != number {
        return Err(CANCELLED.into());
    }
    progress.stop = None;
    match result {
        Ok(Ok(package)) => {
            progress.package = Some((update, package));
            Ok(())
        }
        Ok(Err(err)) => Err(explain_download(&err)),
        Err(_) => Err("The download stopped unexpectedly. Try again.".into()),
    }
}

/// Stop the download that is running, if there is one.
#[tauri::command]
pub fn update_cancel(updates: State<'_, Updates>) {
    updates.stop_download();
}

/// Install what `update_download` fetched and start the new version. The UI saves its state
/// first (`state_save`): once this succeeds the app is closing.
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let Some((update, package)) = lock(&app.state::<Updates>().progress).package.take() else {
        return Err("The update hasn't been downloaded yet.".into());
    };
    tauri::async_runtime::spawn_blocking(move || {
        if cfg!(windows) {
            save_before_exit(&app);
        }
        let updates = app.state::<Updates>();
        let replacing = lock(&updates.replacing);
        let installed = replace_app(&update, &package);
        drop(replacing);
        installed.map_err(|err| explain(&err))?;
        app.request_restart();
        Ok(())
    })
    .await
    .map_err(|err| format!("The update stopped unexpectedly ({err})."))?
}

/// Verifies the package again and puts it in place. On Windows it returns only if the installer didn't
/// start.
#[cfg(not(target_os = "linux"))]
fn replace_app(update: &Update, package: &[u8]) -> Result<(), Error> {
    update.install(package)
}

/// The plugin moves the running AppImage away before it writes the new one, which leaves no app that
/// starts if this one is ended in between (a log-out, a power cut).
#[cfg(target_os = "linux")]
fn replace_app(update: &Update, package: &[u8]) -> Result<(), Error> {
    update.verify(package)?;
    let path = std::env::var_os("APPIMAGE").ok_or(Error::FailedToDetermineExtractPath)?;
    replace_appimage(Path::new(&path), package)
}

#[cfg(target_os = "linux")]
fn replace_appimage(path: &Path, package: &[u8]) -> Result<(), Error> {
    use std::os::unix::fs::PermissionsExt;
    // The signature says who made the package and its version, not which system it is for.
    if !package.starts_with(b"\x7fELF") {
        return Err(Error::InvalidUpdaterFormat);
    }
    let mode = std::fs::metadata(path)?.permissions().mode();
    Ok(whole_file::replace(path, package, mode & 0o777)?)
}

/// On Windows the app ends as soon as the installer has started, without the exit event that
/// saves the window's place and closes the history.
fn save_before_exit<R: Runtime>(app: &AppHandle<R>) {
    // From the main thread: the plugin reads the window under a lock that thread may be waiting for.
    let (saved, wait) = mpsc::channel();
    let handle = app.clone();
    let asked = app.run_on_main_thread(move || {
        let _ = handle.save_window_state(crate::window_state_flags());
        let _ = saved.send(());
    });
    if asked.is_ok() {
        let _ = wait.recv_timeout(Duration::from_secs(5));
    }
    app.state::<HistoryDb>().close();
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::thread;

    use serde_json::json;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::App;

    use super::*;
    use crate::temp_dir::TempDir;

    /// A key made for these tests, and its signature of `PACKAGE` as version 9.9.9.
    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEJFMDU1OTA0QjZFOTQ4MTUKUldRVlNPbTJCRmtGdm82T0ZMUm9CcStKTWhVYkFUUjdhUUNsVERTYld0dkpNTkZ5NmdrYkRkOCsK";
    const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRVlNPbTJCRmtGdm1Hb3hITUZ1TEE1bUNYK2VDdllFVkt3SjBhRzlMWGlzTFlRa0hFcFlVVDVlcCtrNlNKUzY5YnN0TTQ1eUhieTR5MFB4ejRmajV0TlpmZTI0UVBMa0FFPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NDY1NDg1CWZpbGU6U3RhdHNpZnlfOS45LjlfdGVzdC5iaW4JdmVyc2lvbjo5LjkuOQpsL1NhWkEzNzFaNHJEVy91NnVUZzJmOEEvZkZLN1Vrc3IzYzJCdjVZOVRvMWNqRFE1NUhtYlYrbktoQmJhd3NPdkpmdHFQUE55bHIzb3hsbHNUUXVEUT09Cg==";
    const PACKAGE: &[u8] = b"a new Statsify";

    /// What the test server does with a request.
    #[derive(Clone, Copy)]
    enum Answer {
        Send(&'static [u8]),
        Status(&'static str),
        /// Say more is coming than is sent, then hang up.
        CutShort,
        /// Send half and wait.
        Stall,
    }

    fn reply(mut stream: TcpStream, manifest: &str, file: Answer) {
        let mut request = [0; 4096];
        let read = stream.read(&mut request).unwrap_or(0);
        let asks_for_file = request[..read].starts_with(b"GET /file");
        let answer = |status: &str, length: usize| {
            format!("HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n")
        };
        if !asks_for_file {
            let _ = write!(stream, "{}{manifest}", answer("200 OK", manifest.len()));
            return;
        }
        let half = &PACKAGE[..PACKAGE.len() / 2];
        let (head, body) = match file {
            Answer::Send(body) => (answer("200 OK", body.len()), body),
            Answer::Status(status) => (answer(status, 0), &[][..]),
            Answer::CutShort | Answer::Stall => (answer("200 OK", PACKAGE.len()), half),
        };
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(body);
        if let Answer::Stall = file {
            // Until the app hangs up.
            let _ = stream.read(&mut request);
        }
    }

    /// Stands in for GitHub: `latest.json` as given, with the address of the file it serves.
    fn serve(manifest: impl FnOnce(&str) -> String, file: Answer) -> String {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", server.local_addr().unwrap());
        let manifest = manifest(&format!("{address}/file"));
        thread::spawn(move || {
            for stream in server.incoming().flatten() {
                let manifest = manifest.clone();
                thread::spawn(move || reply(stream, &manifest, file));
            }
        });
        address
    }

    fn manifest_for(version: &str) -> impl FnOnce(&str) -> String + '_ {
        let os = if cfg!(target_os = "macos") {
            "darwin"
        } else {
            std::env::consts::OS
        };
        let platform = format!("{os}-{}", std::env::consts::ARCH);
        move |url| {
            json!({
                "version": version,
                "notes": "Faster",
                "pub_date": "2026-12-28T12:00:00Z",
                "platforms": { platform: { "url": url, "signature": SIGNATURE } }
            })
            .to_string()
        }
    }

    /// The app (version 0.1.0) looking for updates at `address`.
    fn app_with_key(address: &str, key: &str) -> App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".into(),
            json!({
                "endpoints": [format!("{address}/latest.json")],
                "dangerousInsecureTransportProtocol": true,
                "requireSignedVersion": true,
                "pubkey": key,
            }),
        );
        crate::with_commands(mock_builder()).build(context).unwrap()
    }

    fn app(address: &str) -> App<MockRuntime> {
        app_with_key(address, KEY)
    }

    fn check_now(app: &App<MockRuntime>) -> Result<Release, String> {
        tauri::async_runtime::block_on(check(app.handle(), Method::Install))
    }

    fn download_now(app: &App<MockRuntime>) -> Result<(), String> {
        tauri::async_runtime::block_on(update_download(app.handle().clone()))
    }

    fn has_package(app: &App<MockRuntime>) -> bool {
        lock(&app.state::<Updates>().progress).package.is_some()
    }

    #[test]
    fn only_copies_that_can_be_replaced_replace_themselves() {
        let exe = Path::new("/usr/bin/spotify-stats");
        for bundle in [BundleType::Nsis, BundleType::Msi] {
            assert_eq!(method_for(Some(bundle), exe, false), Method::Install);
        }
        assert_eq!(
            method_for(Some(BundleType::AppImage), exe, true),
            Method::Install
        );
        // Unpacked, an AppImage is a folder of files.
        assert_eq!(
            method_for(Some(BundleType::AppImage), exe, false),
            Method::Download
        );
        assert_eq!(
            method_for(Some(BundleType::Deb), exe, false),
            Method::Download
        );
        assert_eq!(method_for(None, exe, false), Method::Download);
    }

    #[cfg(unix)]
    #[test]
    fn the_variables_of_another_appimage_are_not_its_own() {
        let mount = TempDir::new("mount");
        let exe = mount.canonicalize().unwrap().join("usr/bin/spotify-stats");
        assert!(runs_from(&exe, &mount));
        // As mounted, but named through a link.
        let link = mount.join("link");
        std::os::unix::fs::symlink(&*mount, &link).unwrap();
        assert!(runs_from(&exe, &link));
        let other = TempDir::new("other-mount");
        assert!(!runs_from(&exe, &other));
        assert!(!runs_from(&exe, Path::new("/tmp/.mount_gone")));
    }

    #[test]
    fn a_mac_app_is_replaced_only_where_it_can_be() {
        let from = |path| method_for(Some(BundleType::App), Path::new(path), false);
        assert_eq!(
            from("/Applications/Statsify.app/Contents/MacOS/spotify-stats"),
            Method::Install
        );
        for path in [
            "/Volumes/Statsify/Statsify.app/Contents/MacOS/spotify-stats",
            "/private/var/folders/x/AppTranslocation/1/d/Statsify.app/Contents/MacOS/spotify-stats",
        ] {
            assert_eq!(from(path), Method::Move, "{path}");
        }
    }

    #[test]
    fn a_newer_release_can_be_installed() {
        let app = app(&serve(manifest_for("9.9.9"), Answer::Send(PACKAGE)));
        let release = check_now(&app).unwrap();
        assert_eq!(release.version, "9.9.9");
        assert!(release.newer);
        assert_eq!(release.notes.as_deref(), Some("Faster"));
        assert_eq!(release.published, Some(1_798_459_200_000));
        assert_eq!(release.method, Method::Install);
        download_now(&app).unwrap();
        assert!(has_package(&app));
    }

    #[test]
    fn the_running_version_and_older_ones_are_not_updates() {
        for version in ["0.1.0", "0.0.9", "0.1.0-beta.1"] {
            let app = app(&serve(manifest_for(version), Answer::Send(PACKAGE)));
            let release = check_now(&app).unwrap();
            assert_eq!(release.version, version);
            assert!(!release.newer, "{version}");
            assert!(download_now(&app).is_err());
        }
    }

    #[test]
    fn a_release_this_copy_cannot_install_is_still_announced() {
        // Nothing for this system in it.
        let manifest = |_: &str| json!({ "version": "9.9.9", "platforms": {} }).to_string();
        let app = app(&serve(manifest, Answer::Send(PACKAGE)));
        let release = check_now(&app).unwrap();
        assert!(release.newer);
        assert_eq!(release.method, Method::Download);

        // No key to check it with.
        let app = app_with_key(&serve(manifest_for("9.9.9"), Answer::Send(PACKAGE)), "");
        assert_eq!(check_now(&app).unwrap().method, Method::Download);
        assert!(download_now(&app).is_err());
        assert!(!has_package(&app));
    }

    #[test]
    fn a_failed_check_says_why() {
        let garbage = app(&serve(|_| "<html>".into(), Answer::Send(PACKAGE)));
        assert!(check_now(&garbage)
            .unwrap_err()
            .starts_with("GitHub didn't say"));
        // A port nothing listens on.
        let gone = TcpListener::bind("127.0.0.1:0").unwrap().local_addr();
        let offline = app(&format!("http://{}", gone.unwrap()));
        assert_eq!(check_now(&offline).unwrap_err(), UNREACHABLE);
    }

    #[test]
    fn a_file_the_key_did_not_sign_is_refused() {
        let unsigned = "The download isn't signed by Statsify's maker, so it wasn't installed.";
        let altered = app(&serve(
            manifest_for("9.9.9"),
            Answer::Send(b"a bad Statsify"),
        ));
        check_now(&altered).unwrap();
        assert_eq!(download_now(&altered).unwrap_err(), unsigned);
        assert!(!has_package(&altered));

        // The genuine 9.9.9, announced as a version it isn't.
        let renamed = app(&serve(manifest_for("10.0.0"), Answer::Send(PACKAGE)));
        check_now(&renamed).unwrap();
        assert_eq!(download_now(&renamed).unwrap_err(), unsigned);
        assert!(!has_package(&renamed));
    }

    #[test]
    fn a_failed_download_says_why_and_can_be_tried_again() {
        for (file, why) in [
            (Answer::CutShort, "The download was cut short."),
            (Answer::Status("404 Not Found"), "GitHub didn't send"),
        ] {
            let app = app(&serve(manifest_for("9.9.9"), file));
            check_now(&app).unwrap();
            for _ in 0..2 {
                let err = download_now(&app).unwrap_err();
                assert!(err.starts_with(why), "{err}");
            }
            assert!(!has_package(&app));
        }
    }

    #[test]
    fn a_download_can_be_stopped() {
        let app = app(&serve(manifest_for("9.9.9"), Answer::Stall));
        check_now(&app).unwrap();
        let running = tauri::async_runtime::spawn(update_download(app.handle().clone()));
        while lock(&app.state::<Updates>().progress).stop.is_none() {
            thread::sleep(Duration::from_millis(5));
        }
        update_cancel(app.state());
        let result = tauri::async_runtime::block_on(running).unwrap();
        assert_eq!(result.unwrap_err(), CANCELLED);
        assert!(!has_package(&app));
    }

    #[test]
    fn stopping_drops_what_was_downloaded_but_not_the_next_download() {
        let app = app(&serve(manifest_for("9.9.9"), Answer::Send(PACKAGE)));
        check_now(&app).unwrap();
        download_now(&app).unwrap();
        update_cancel(app.state());
        assert!(!has_package(&app));
        download_now(&app).unwrap();
        assert!(has_package(&app));
    }

    #[test]
    fn nothing_is_installed_before_it_is_downloaded() {
        let app = app("http://127.0.0.1:9");
        let install = update_install(app.handle().clone());
        assert_eq!(
            tauri::async_runtime::block_on(install).unwrap_err(),
            "The update hasn't been downloaded yet."
        );
    }

    #[test]
    fn quitting_waits_for_a_replacement_under_way() {
        let updates = Arc::new(Updates::default());
        let replacing = lock(&updates.replacing);
        let (done, waited) = mpsc::channel();
        let quitting = updates.clone();
        thread::spawn(move || {
            quitting.finish_replacing();
            done.send(()).unwrap();
        });
        assert!(waited.recv_timeout(Duration::from_millis(50)).is_err());
        drop(replacing);
        waited.recv_timeout(Duration::from_secs(5)).unwrap();
    }
    #[cfg(target_os = "linux")]
    mod appimage {
        use std::fs::{self, Permissions};
        use std::os::unix::fs::PermissionsExt;
        use std::path::PathBuf;
        use std::sync::atomic::{AtomicBool, Ordering};

        use super::*;

        fn package(fill: u8) -> Vec<u8> {
            let mut bytes = b"\x7fELF".to_vec();
            bytes.resize(3_000_000, fill);
            bytes
        }

        fn installed(dir: &Path) -> PathBuf {
            let path = dir.join("Statsify.AppImage");
            fs::write(&path, package(0)).unwrap();
            fs::set_permissions(&path, Permissions::from_mode(0o755)).unwrap();
            path
        }

        #[test]
        fn there_is_a_whole_app_at_every_moment_of_an_update() {
            let dir = TempDir::new("appimage");
            let path = installed(&dir);
            let done = AtomicBool::new(false);
            thread::scope(|scope| {
                scope.spawn(|| {
                    while !done.load(Ordering::Relaxed) {
                        let app = fs::metadata(&path).unwrap();
                        assert_eq!(app.len(), 3_000_000);
                        assert_eq!(app.permissions().mode() & 0o777, 0o755);
                    }
                });
                for version in 1..=10 {
                    replace_appimage(&path, &package(version)).unwrap();
                }
                done.store(true, Ordering::Relaxed);
            });
            assert!(fs::read(&path).unwrap() == package(10));
            assert_eq!(fs::read_dir(&*dir).unwrap().count(), 1, "nothing is left");
        }

        #[test]
        fn a_failed_update_leaves_the_app_as_it_was() {
            let dir = TempDir::new("appimage-failed");
            let path = installed(&dir);
            // Signed for this version, but a Mac's.
            assert!(replace_appimage(&path, b"\x1f\x8b a .tar.gz").is_err());
            // Writing to /dev/full fails as a full disk does.
            std::os::unix::fs::symlink("/dev/full", dir.join("Statsify.AppImage.tmp")).unwrap();
            let full = replace_appimage(&path, &package(1)).unwrap_err();
            assert!(explain(&full).contains("No space left"), "{full}");
            assert!(fs::read(&path).unwrap() == package(0));
            assert_eq!(fs::read_dir(&*dir).unwrap().count(), 1, "nothing is left");
        }
    }
}
