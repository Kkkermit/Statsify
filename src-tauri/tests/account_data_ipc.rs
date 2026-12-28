//! What was kept of a data export, with the arguments `app/accountData/storage.ts` sends. It shares
//! the history's database file, and neither ever touches the other's data.

mod common;

use std::path::Path;

use common::{app_in, apply, call, load_history, TempDir, Window};
use rusqlite::Connection;
use serde_json::{json, Value};
use spotify_stats_lib::history::{HistoryDb, FILE_NAME};
use tauri::Manager;

fn load(window: &Window, owner: &str) -> Result<Option<String>, String> {
    call(window, "account_data_load", json!({ "owner": owner }))
        .map(|kept| kept.as_str().map(String::from))
}

fn save(window: &Window, owner: &str, json: &str) -> Result<Value, String> {
    let args = json!({ "owner": owner, "json": json });
    call(window, "account_data_save", args)
}

fn delete(window: &Window, owner: &str) -> Result<Value, String> {
    call(window, "account_data_delete", json!({ "owner": owner }))
}

fn save_history(window: &Window, plays: u32) {
    let rows: Vec<Value> = (0..plays)
        .map(|i| {
            let ended_at = 1_700_000_000_000.0 + f64::from(i);
            json!([
                ended_at,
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
    let change = json!({ "replace": true, "insert": rows, "delete": [] });
    apply(window, "me", change, 1).unwrap();
}

fn history(window: &Window) -> Vec<u8> {
    load_history(window, "me").unwrap()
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
        let (app, window) = app_in(&dir);
        assert_eq!(load(&window, "me").unwrap(), None);
        save(&window, "me", r#"{"version":1}"#).unwrap();
        save(&window, "me", json).unwrap();
        assert_eq!(load(&window, "someone else").unwrap(), None);
        app.state::<HistoryDb>().close();
    }
    let (_app, window) = app_in(&dir);
    assert_eq!(load(&window, "me").unwrap().as_deref(), Some(json));
}

#[test]
fn the_history_and_what_was_kept_are_erased_apart() {
    let dir = TempDir::new("apart");
    let (_app, window) = app_in(&dir);
    save_history(&window, 50);
    save(&window, "me", r#"{"parts":{}}"#).unwrap();
    save(&window, "you", r#"{"parts":{"yours":1}}"#).unwrap();
    let before = history(&window);

    delete(&window, "me").unwrap();
    assert_eq!(load(&window, "me").unwrap(), None);
    assert!(load(&window, "you").unwrap().is_some());
    assert_eq!(history(&window), before);

    save(&window, "me", r#"{"parts":{}}"#).unwrap();
    let erase = json!({ "owner": "me" });
    call(&window, "history_delete", erase).unwrap();
    assert!(history(&window).is_empty());
    assert!(load(&window, "me").unwrap().is_some());
}

#[test]
fn a_removed_part_and_an_erased_account_leave_no_trace_in_the_files() {
    let dir = TempDir::new("trace");
    let db = dir.join(FILE_NAME);
    let (_app, window) = app_in(&dir);
    save_history(&window, 20);
    let part = |secret: &str| format!(r#"{{"kept":"{}"}}"#, format!("{secret} ").repeat(5_000));
    save(&window, "me", &part("First secret")).unwrap();
    assert!(files_hold(&db, "First secret"));
    // Smaller, so most of the first one's room in the file is left free.
    save(&window, "me", r#"{"kept":"Second secret"}"#).unwrap();
    assert!(!files_hold(&db, "First secret"));
    assert!(files_hold(&db, "Second secret"));
    delete(&window, "me").unwrap();
    assert!(!files_hold(&db, "Second secret"));
    assert!(!history(&window).is_empty());
}

#[test]
fn hostile_saves_are_refused_and_change_nothing() {
    let dir = TempDir::new("hostile");
    let (_app, window) = app_in(&dir);
    save(&window, "me", r#"{"good":true}"#).unwrap();
    let nested = format!(
        r#"{{"a":{}{}}}"#,
        "[".repeat(1_000_000),
        "]".repeat(999_999)
    );
    for bad in ["", "null", "[]", "5", r#"{"a":"#, r#"{"a":1} {}"#, &nested] {
        let err = save(&window, "me", bad).unwrap_err();
        assert!(err.contains("Invalid account data"), "{err}");
    }
    let huge = format!(r#"{{"a":"{}"}}"#, "x".repeat(64 * 1024 * 1024));
    let err = save(&window, "me", &huge).unwrap_err();
    assert!(err.contains("more than Statsify can keep"), "{err}");
    for owner in ["", "me\u{0}", &"x".repeat(129)] {
        assert!(load(&window, owner).is_err());
        assert!(save(&window, owner, "{}").is_err());
        assert!(delete(&window, owner).is_err());
    }
    assert_eq!(
        load(&window, "me").unwrap().as_deref(),
        Some(r#"{"good":true}"#)
    );
}

/// The file's schema version stays the same, so an older Statsify goes on opening it.
#[test]
fn a_file_from_before_gets_its_table_with_the_first_save() {
    let dir = TempDir::new("before");
    let db = dir.join(FILE_NAME);
    let tables = || -> (i32, i64) {
        let conn = Connection::open(&db).unwrap();
        let count =
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'account_data'";
        (
            conn.pragma_query_value(None, "user_version", |r| r.get(0))
                .unwrap(),
            conn.query_row(count, [], |r| r.get(0)).unwrap(),
        )
    };
    let (_app, window) = app_in(&dir);
    save_history(&window, 10);
    let (version, count) = tables();
    assert_eq!(count, 0);
    assert_eq!(load(&window, "me").unwrap(), None);
    delete(&window, "me").unwrap();
    assert_eq!(tables(), (version, 0));
    save(&window, "me", "{}").unwrap();
    assert_eq!(tables(), (version, 1));
    // Edited by hand to something other than text.
    Connection::open(&db)
        .unwrap()
        .execute("UPDATE account_data SET data = x'ff00'", [])
        .unwrap();
    assert_eq!(load(&window, "me").unwrap(), None);
    save(&window, "me", r#"{"again":1}"#).unwrap();
    assert!(load(&window, "me").unwrap().is_some());
}

#[test]
fn files_the_history_refuses_are_refused_here_too() {
    let dir = TempDir::new("refused");
    let db = dir.join(FILE_NAME);
    Connection::open(&db)
        .unwrap()
        .execute_batch("PRAGMA user_version = 99; CREATE TABLE newer (x);")
        .unwrap();
    let damaged = b"not a database".repeat(100);
    for (contents, reason) in [(None, "newer version"), (Some(&damaged), "damaged")] {
        if let Some(contents) = contents {
            std::fs::write(&db, contents).unwrap();
        }
        let before = std::fs::read(&db).unwrap();
        let (_app, window) = app_in(&dir);
        for answer in [
            load(&window, "me").map(|_| Value::Null),
            save(&window, "me", "{}"),
            delete(&window, "me"),
        ] {
            let err = answer.unwrap_err();
            assert!(err.contains(reason), "{err}");
        }
        assert_eq!(std::fs::read(&db).unwrap(), before);
    }
}
