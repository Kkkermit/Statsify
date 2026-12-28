//! The history commands with the arguments `app/history/sqlite.ts` sends.

mod common;

use common::{app_in, apply, call, count_plays, load_history, split_history, TempDir, Window};
use serde_json::{json, Value};
use spotify_stats_lib::history::{self, HistoryDb};
use tauri::Manager;

const T0: f64 = 1_700_000_000_000.0;

/// A play as the UI sends it (`PlayRow` in `app/history/diff.ts`).
fn play(ended_at: f64, name: &str) -> Value {
    json!([ended_at, 180_000, name, "Artist", "Album", null, 0, null, null, null, null])
}

fn plays(from: u32, n: u32) -> Vec<Value> {
    (from..from + n)
        .map(|i| play(T0 + f64::from(i), &format!("song {}", i % 9)))
        .collect()
}

fn save(window: &Window, change: Value) -> Result<u64, String> {
    apply(window, "me", change, 1)
}

fn replace(window: &Window, plays: Vec<Value>) -> Result<u64, String> {
    save(
        window,
        json!({ "replace": true, "insert": plays, "delete": [] }),
    )
}

fn add(window: &Window, plays: Vec<Value>) -> Result<u64, String> {
    save(
        window,
        json!({ "replace": false, "insert": plays, "delete": [] }),
    )
}

fn stage(window: &Window, id: &str, first: bool, plays: Vec<Value>) -> Result<Value, String> {
    let part = json!({ "id": id, "first": first, "insert": plays });
    call(
        window,
        "history_stage",
        json!({ "owner": "me", "stage": part }),
    )
}

fn load(window: &Window) -> Result<Vec<u8>, String> {
    load_history(window, "me")
}

fn stored(window: &Window) -> u64 {
    count_plays(&load(window).unwrap())
}

#[test]
fn saves_loads_and_erases_a_history() {
    let dir = TempDir::new("history");
    let (_app, window) = app_in(&dir);
    assert!(load(&window).unwrap().is_empty());

    // What `sqliteSave` sends for a first save.
    let change = json!({
        "replace": true,
        "insert": [
            [T0, 180_000, "Song", "Artist", "Album", "spotify:track:0000000000000000000001", 0, "windows", "GB", "https://i.scdn.co/image/a", 201_000],
            [T0 + 60_000.0, 15_000, "Other", "Artist", "Album", null, 1, null, null, null, null]
        ],
        "delete": [],
        "meta": { "sources": [{ "kind": "api", "label": "Tracked by this app", "plays": 2, "importedAt": 1 }], "podcastMs": 0, "podcastPlays": 0, "updatedAt": T0 + 100_000.0 }
    });
    let saved = call(
        &window,
        "history_apply",
        json!({ "owner": "me", "change": change }),
    );
    assert_eq!(saved, Ok(json!(2)));

    let blob = load(&window).unwrap();
    let (header, columns) = split_history(&blob);
    assert_eq!(header["n"], 2);
    assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/a");
    assert_eq!(columns.len(), 2 * 19);

    let info = call(&window, "history_info", json!({})).unwrap();
    assert_eq!(info["plays"], 2);
    assert!(info["path"].as_str().unwrap().ends_with(history::FILE_NAME));
    assert!(info["bytes"].as_u64().unwrap() > 0);

    call(&window, "history_delete", json!({ "owner": "me" })).unwrap();
    assert!(load(&window).unwrap().is_empty());
}

#[test]
fn hostile_saves_are_refused_or_clipped() {
    let dir = TempDir::new("hostile");
    let (_app, window) = app_in(&dir);
    // A megabyte-long name is stored clipped to 300 bytes, between characters.
    let long = "é".repeat(500_000);
    assert_eq!(replace(&window, vec![play(T0, &long)]), Ok(1));
    let blob = load(&window).unwrap();
    assert_eq!(split_history(&blob).0["tracks"][0][0], "é".repeat(150));

    let refused = [
        // Impossible dates.
        play(1_000.0, "old"),
        play(T0 * 10.0, "future"),
        play(1e300, "huge"),
        play(-T0, "negative"),
        // Impossible lengths and flags.
        json!([T0, -1, "s", "a", "b", null, 0, null, null, null, null]),
        json!([T0, 1e12, "s", "a", "b", null, 0, null, null, null, null]),
        json!([T0, 1, "s", "a", "b", null, 256, null, null, null, null]),
        json!([T0, 1, "s", "a", "b", null, -1, null, null, null, null]),
        // Wrong shapes.
        json!([T0, 1, "s", "a"]),
        json!([T0, 1, 5, "a", "b", null, 0, null, null, null, null]),
        json!({ "endedAt": T0 }),
        json!(null),
    ];
    for bad in refused {
        let saved = add(&window, vec![play(T0 + 1.0, "ok"), bad.clone()]);
        assert!(saved.is_err(), "{bad} was accepted");
    }
    for owner in [
        json!(""),
        json!("x".repeat(129)),
        json!("me\u{0}"),
        json!(5),
    ] {
        let args = json!({ "owner": owner });
        assert!(call(&window, "history_load", args.clone()).is_err());
        assert!(call(&window, "history_delete", args).is_err());
    }
    assert_eq!(stored(&window), 1);
    // Deleting plays that were never saved, even impossible ones, changes nothing.
    let never = [play(1e300, "never"), play(-1.0, "never")];
    let change = json!({ "replace": false, "insert": [], "delete": never });
    assert_eq!(save(&window, change), Ok(1));
}

/// The UI saves, loads and erases from several places at once: a sync while an import is saving,
/// say.
#[test]
fn concurrent_commands_run_one_at_a_time() {
    let dir = TempDir::new("concurrent");
    let (_app, window) = app_in(&dir);
    assert_eq!(replace(&window, vec![]), Ok(0));
    let savers: Vec<_> = (0..8)
        .map(|t| {
            let window = window.clone();
            std::thread::spawn(move || {
                for k in 0..10 {
                    let at = T0 + f64::from(t * 1_000 + k);
                    let plays = (0..10)
                        .map(|i| play(at + f64::from(i) * 0.1, "s"))
                        .collect();
                    add(&window, plays).unwrap();
                    load(&window).unwrap();
                }
            })
        })
        .collect();
    for saver in savers {
        saver.join().unwrap();
    }
    assert_eq!(stored(&window), 800);

    // An erase racing saves leaves only plays saved after it.
    let eraser = {
        let window = window.clone();
        std::thread::spawn(move || {
            call(&window, "history_delete", json!({ "owner": "me" })).unwrap();
        })
    };
    for k in 0..5 {
        add(&window, vec![play(T0 + f64::from(k), "late")]).unwrap();
    }
    eraser.join().unwrap();
    let left = stored(&window);
    assert!(left <= 5, "{left} plays survived the erase");
}

#[test]
fn a_rewrite_in_parts_survives_the_app_ending_between_parts() {
    let dir = TempDir::new("staged");
    let (app, window) = app_in(&dir);
    assert_eq!(replace(&window, plays(0, 20)), Ok(20));
    let finish = |id: &str| {
        json!({ "replace": true, "insert": plays(3_000, 5), "delete": [],
            "staged": { "id": id, "plays": 100 } })
    };

    assert_eq!(stage(&window, "r1", true, plays(1_000, 50)), Ok(json!(50)));
    assert_eq!(
        stage(&window, "r1", false, plays(2_000, 50)),
        Ok(json!(100))
    );
    // As when the app quits.
    app.state::<HistoryDb>().close();
    assert_eq!(stored(&window), 20);
    let err = save(&window, finish("r1")).unwrap_err();
    assert_eq!(err, history::INTERRUPTED);
    assert_eq!(stored(&window), 20);

    assert_eq!(stage(&window, "r2", true, plays(1_000, 50)), Ok(json!(50)));
    assert_eq!(
        stage(&window, "r2", false, plays(2_000, 50)),
        Ok(json!(100))
    );
    assert_eq!(save(&window, finish("r2")), Ok(105));
    let blob = load(&window).unwrap();
    let (header, columns) = split_history(&blob);
    assert_eq!(header["n"], 105);
    let first = f64::from_le_bytes(columns[..8].try_into().unwrap());
    assert_eq!(first, T0 + 1_000.0, "the old plays are gone");
}

#[test]
fn a_change_computed_from_another_history_is_refused() {
    let dir = TempDir::new("expect");
    let (_app, window) = app_in(&dir);
    assert_eq!(replace(&window, plays(0, 3)), Ok(3));
    let expecting = |held: u32| {
        json!({ "replace": false, "insert": plays(10, 1), "delete": [],
            "expect": { "plays": held, "updatedAt": 1 } })
    };
    assert_eq!(
        save(&window, expecting(2)),
        Err(history::CHANGED.to_string())
    );
    assert_eq!(save(&window, expecting(3)), Ok(4));
}

#[test]
fn a_damaged_file_is_refused_and_left_alone() {
    let dir = TempDir::new("damaged");
    let path = dir.join(history::FILE_NAME);
    let garbage = b"definitely not a database, but someone's precious file".repeat(100);
    std::fs::write(&path, &garbage).unwrap();
    let (_app, window) = app_in(&dir);
    let err = load(&window).unwrap_err();
    assert!(
        err.contains("The history database file is damaged"),
        "{err}"
    );
    assert!(replace(&window, vec![play(T0, "new")]).is_err());
    assert!(call(&window, "history_delete", json!({ "owner": "me" })).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), garbage);
}

#[test]
fn a_truncated_file_does_not_load_as_a_shorter_history() {
    let dir = TempDir::new("truncated");
    let path = dir.join(history::FILE_NAME);
    let (app, window) = app_in(&dir);
    let plays = (0..5_000)
        .map(|i| play(T0 + f64::from(i), &format!("song {}", i % 500)))
        .collect();
    assert_eq!(replace(&window, plays), Ok(5_000));
    app.state::<HistoryDb>().close();
    assert!(!path.with_extension("sqlite3-wal").exists());
    let bytes = std::fs::read(&path).unwrap();
    std::fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
    match load(&window) {
        Err(err) => assert!(err.contains("The history database"), "{err}"),
        Ok(blob) => panic!("loaded {} from half a file", count_plays(&blob)),
    }
}

#[test]
fn a_damaged_file_put_right_opens_without_a_restart() {
    let dir = TempDir::new("put-right");
    let path = dir.join(history::FILE_NAME);
    let (app, window) = app_in(&dir);
    assert_eq!(replace(&window, plays(0, 3_000)), Ok(3_000));
    app.state::<HistoryDb>().close();
    let good = std::fs::read(&path).unwrap();
    for damage in [
        &good[..good.len() / 3],
        &b"not a database at all".repeat(50)[..],
    ] {
        std::fs::write(&path, damage).unwrap();
        let err = load(&window).unwrap_err();
        assert!(err.contains("The history database"), "{err}");
        assert!(add(&window, plays(9_000, 1)).is_err());
        std::fs::write(&path, &good).unwrap();
        assert_eq!(stored(&window), 3_000);
        app.state::<HistoryDb>().close();
    }
    // An empty file is a new database: it held nothing to keep.
    std::fs::write(&path, b"").unwrap();
    assert!(load(&window).unwrap().is_empty());
    assert_eq!(replace(&window, plays(0, 2)), Ok(2));
}
