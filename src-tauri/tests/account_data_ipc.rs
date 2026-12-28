//! What was kept of a data export, through Tauri's IPC layer (mock runtime), with the exact
//! argument shapes the UI sends (`app/accountData/storage.ts`): it shares the history's database
//! file, and neither ever touches the other's data.

mod common;

use std::path::{Path, PathBuf};

use common::{invoke_request, open_main, APP_ORIGIN};
use rusqlite::Connection;
use spotify_stats_lib::history::{self, HistoryDb};
use tauri::ipc::{InvokeResponse, InvokeResponseBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{App, Manager, WebviewWindow};

/// A fresh folder for one test's database, removed afterwards.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("ss-kept-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }

    fn db(&self) -> PathBuf {
        self.0.join(history::FILE_NAME)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

type Window = WebviewWindow<MockRuntime>;

/// The app with every command it registers, storing into `dir`.
fn open_app(dir: &TempDir) -> (App<MockRuntime>, Window) {
    let (app, webview) = open_main(
        spotify_stats_lib::with_commands(mock_builder()),
        mock_context(noop_assets()),
    );
    app.state::<HistoryDb>().set_path(dir.db());
    (app, webview)
}

fn call(
    webview: &Window,
    cmd: &str,
    body: serde_json::Value,
) -> Result<InvokeResponseBody, String> {
    get_ipc_response(webview, invoke_request(APP_ORIGIN, cmd, body)).map_err(|e| e.to_string())
}

fn load(webview: &Window, owner: &str) -> Result<Option<String>, String> {
    let body = serde_json::json!({ "owner": owner });
    call(webview, "account_data_load", body).map(|answer| answer.deserialize().unwrap())
}

fn save(webview: &Window, owner: &str, json: &str) -> Result<(), String> {
    let body = serde_json::json!({ "owner": owner, "json": json });
    call(webview, "account_data_save", body).map(|_| ())
}

fn delete(webview: &Window, owner: &str) -> Result<(), String> {
    let body = serde_json::json!({ "owner": owner });
    call(webview, "account_data_delete", body).map(|_| ())
}

fn save_history(webview: &Window, owner: &str, plays: u32) {
    let rows: Vec<_> = (0..plays)
        .map(|i| {
            serde_json::json!([
                1_700_000_000_000.0 + f64::from(i),
                180_000,
                format!("Song {i}"),
                "Artist",
                "Album",
                null,
                0,
                null,
                null,
                null,
                null
            ])
        })
        .collect();
    let body = serde_json::json!({ "owner": owner, "change": { "replace": true, "insert": rows, "delete": [],
        "meta": { "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1 } } });
    call(webview, "history_apply", body).unwrap();
}

fn history_bytes(webview: &Window, owner: &str) -> Vec<u8> {
    let body = serde_json::json!({ "owner": owner });
    match call(webview, "history_load", body).unwrap() {
        InvokeResponseBody::Raw(bytes) => bytes,
        other => panic!("expected a binary answer, got {other:?}"),
    }
}

/// Whether the database file or its log holds `text`.
fn files_hold(db: &Path, text: &str) -> bool {
    [db.to_path_buf(), db.with_extension("sqlite3-wal")]
        .iter()
        .any(|file| {
            let bytes = std::fs::read(file).unwrap_or_default();
            bytes.windows(text.len()).any(|w| w == text.as_bytes())
        })
}

#[test]
fn what_was_kept_comes_back_as_it_was_after_a_restart() {
    let dir = TempDir::new("restart");
    let json = r#"{"version":1,"owner":"me","parts":{"searches":{"searches":[{"at":1,"query":"caf\u00e9 \ud83d \"é😀\"","opened":[]}]}}}"#;
    {
        let (app, webview) = open_app(&dir);
        assert_eq!(load(&webview, "me").unwrap(), None);
        save(&webview, "me", r#"{"version":1}"#).unwrap();
        save(&webview, "me", json).unwrap();
        assert_eq!(load(&webview, "someone else").unwrap(), None);
        app.state::<HistoryDb>().close();
    }
    let (_app, webview) = open_app(&dir);
    assert_eq!(load(&webview, "me").unwrap().as_deref(), Some(json));
}

#[test]
fn the_history_and_what_was_kept_are_erased_apart() {
    let dir = TempDir::new("apart");
    let (_app, webview) = open_app(&dir);
    save_history(&webview, "me", 50);
    save(&webview, "me", r#"{"parts":{}}"#).unwrap();
    save(&webview, "you", r#"{"parts":{"yours":1}}"#).unwrap();
    let before = history_bytes(&webview, "me");

    delete(&webview, "me").unwrap();
    assert_eq!(load(&webview, "me").unwrap(), None);
    assert!(load(&webview, "you").unwrap().is_some());
    assert_eq!(history_bytes(&webview, "me"), before);

    save(&webview, "me", r#"{"parts":{}}"#).unwrap();
    let erase = serde_json::json!({ "owner": "me" });
    call(&webview, "history_delete", erase).unwrap();
    assert!(history_bytes(&webview, "me").is_empty());
    assert!(load(&webview, "me").unwrap().is_some());
}

/// While the app keeps the database open, as the user would find the files right after.
#[test]
fn a_removed_part_and_an_erased_account_leave_no_trace_in_the_files() {
    let dir = TempDir::new("trace");
    let (_app, webview) = open_app(&dir);
    save_history(&webview, "me", 20);
    let part = |secret: &str| format!(r#"{{"kept":"{}"}}"#, format!("{secret} ").repeat(5_000));
    save(&webview, "me", &part("First secret")).unwrap();
    assert!(files_hold(&dir.db(), "First secret"));
    // Smaller, so most of what the first took is left free.
    save(&webview, "me", r#"{"kept":"Second secret"}"#).unwrap();
    assert!(!files_hold(&dir.db(), "First secret"));
    assert!(files_hold(&dir.db(), "Second secret"));
    delete(&webview, "me").unwrap();
    assert!(!files_hold(&dir.db(), "Second secret"));
    assert!(!history_bytes(&webview, "me").is_empty());
}

#[test]
fn hostile_saves_are_refused_and_change_nothing() {
    let dir = TempDir::new("hostile");
    let (_app, webview) = open_app(&dir);
    save(&webview, "me", r#"{"good":true}"#).unwrap();
    let nested = format!(
        r#"{{"a":{}{}}}"#,
        "[".repeat(1_000_000),
        "]".repeat(999_999)
    );
    for bad in ["", "null", "[]", "5", r#"{"a":"#, r#"{"a":1} {}"#, &nested] {
        let err = save(&webview, "me", bad).unwrap_err();
        assert!(err.contains("Invalid account data"), "{err}");
    }
    let huge = format!(r#"{{"a":"{}"}}"#, "x".repeat(64 * 1024 * 1024));
    let err = save(&webview, "me", &huge).unwrap_err();
    assert!(err.contains("more than Statsify can keep"), "{err}");
    for owner in ["", "me\u{0}", &"x".repeat(129)] {
        assert!(load(&webview, owner).is_err());
        assert!(save(&webview, owner, "{}").is_err());
        assert!(delete(&webview, owner).is_err());
    }
    assert_eq!(
        load(&webview, "me").unwrap().as_deref(),
        Some(r#"{"good":true}"#)
    );
}

/// A file from before this table opens as it is: reading never writes to it, and the table comes
/// with the first save. Its version stays the same, so an older Statsify goes on opening it.
#[test]
fn a_file_from_before_gets_its_table_with_the_first_save() {
    let dir = TempDir::new("before");
    let tables = || -> (i32, i64) {
        let conn = Connection::open(dir.db()).unwrap();
        let count =
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'account_data'";
        (
            conn.pragma_query_value(None, "user_version", |r| r.get(0))
                .unwrap(),
            conn.query_row(count, [], |r| r.get(0)).unwrap(),
        )
    };
    let (_app, webview) = open_app(&dir);
    save_history(&webview, "me", 10);
    let (version, count) = tables();
    assert_eq!(count, 0);
    assert_eq!(load(&webview, "me").unwrap(), None);
    delete(&webview, "me").unwrap();
    assert_eq!(tables(), (version, 0));
    save(&webview, "me", "{}").unwrap();
    assert_eq!(tables(), (version, 1));
    // Something other than text in it, by hand, is nothing kept, and the next save replaces it.
    Connection::open(dir.db())
        .unwrap()
        .execute("UPDATE account_data SET data = x'ff00'", [])
        .unwrap();
    assert_eq!(load(&webview, "me").unwrap(), None);
    save(&webview, "me", r#"{"again":1}"#).unwrap();
    assert!(load(&webview, "me").unwrap().is_some());
}

/// A file from a newer Statsify, or one that isn't a database, is refused and left as it is.
#[test]
fn files_the_history_refuses_are_refused_here_too() {
    let dir = TempDir::new("refused");
    Connection::open(dir.db())
        .unwrap()
        .execute_batch("PRAGMA user_version = 99; CREATE TABLE newer (x);")
        .unwrap();
    let damaged = b"not a database".repeat(100);
    for (contents, reason) in [(None, "newer version"), (Some(&damaged), "damaged")] {
        if let Some(contents) = contents {
            std::fs::write(dir.db(), contents).unwrap();
        }
        let before = std::fs::read(dir.db()).unwrap();
        let (_app, webview) = open_app(&dir);
        for answer in [
            load(&webview, "me").map(|_| ()),
            save(&webview, "me", "{}"),
            delete(&webview, "me"),
        ] {
            let err = answer.unwrap_err();
            assert!(err.contains(reason), "{err}");
        }
        assert_eq!(std::fs::read(dir.db()).unwrap(), before);
    }
}

/// Saving a large export takes a moment: never on the thread that draws the window.
#[test]
fn commands_answer_off_the_calling_thread() {
    let dir = TempDir::new("thread");
    let (_app, webview) = open_app(&dir);
    let caller = std::thread::current().id();
    for (cmd, body) in [
        (
            "account_data_save",
            serde_json::json!({ "owner": "me", "json": "{}" }),
        ),
        ("account_data_load", serde_json::json!({ "owner": "me" })),
        ("account_data_delete", serde_json::json!({ "owner": "me" })),
    ] {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        webview.clone().on_message(
            invoke_request(APP_ORIGIN, cmd, body),
            Box::new(move |_webview, _cmd, response, _callback, _error| {
                let ok = matches!(response, InvokeResponse::Ok(_));
                tx.send((std::thread::current().id(), ok)).unwrap();
            }),
        );
        let (answered_on, ok) = rx.recv().expect("the command answers");
        assert!(ok, "{cmd} failed");
        assert_ne!(answered_on, caller, "{cmd} ran on the calling thread");
    }
}
