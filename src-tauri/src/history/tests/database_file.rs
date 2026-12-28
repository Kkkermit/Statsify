//! The database file: upgrades, refusals, and files locked, damaged, moved or read-only.

use rusqlite::config::DbConfig;

use super::super::database::{db_error, LOG_LIMIT, SCHEMA, SCHEMA_VERSION};
use super::*;

/// The schema before version 3, which had no index of plays by song.
fn schema_v2() -> String {
    let index = SCHEMA.find("-- Removing a song").unwrap();
    let v2 = &SCHEMA[..index];
    assert!(!v2.contains("plays_song"));
    v2.to_string()
}

fn has_index(conn: &Connection, name: &str) -> bool {
    conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?1",
        [name],
        |r| r.get::<_, i64>(0),
    )
    .unwrap()
        == 1
}

#[test]
fn upgrades_a_version_1_file_in_place() {
    let conn = Connection::open_in_memory().unwrap();
    // The v1 accounts table had no extras column.
    let v1 = schema_v2()
        .replace("NOT NULL,            -- unix ms", "NOT NULL             -- unix ms")
        .replace("\n    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON: podcast and audiobook plays per show (v2)", "");
    assert!(!v1.contains("extras"));
    conn.execute_batch(&v1).unwrap();
    conn.pragma_update(None, "user_version", 1).unwrap();
    conn.execute(
        "INSERT INTO accounts (owner, sources, podcast_ms, podcast_plays, updated_at) VALUES ('me', '[]', 9, 2, 1)",
        [],
    )
    .unwrap();
    assert!(
        conn.prepare("SELECT extras FROM accounts").is_err(),
        "the test starts from a v1 file"
    );
    migrate(&conn).unwrap();
    let version: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(version, SCHEMA_VERSION);
    assert!(has_index(&conn, "plays_song"));
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["podcastMs"], 9);
    assert_eq!(header["extras"], serde_json::json!({}));
    migrate(&conn).unwrap();
}

#[test]
fn upgrades_a_version_2_file_in_place() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(&schema_v2()).unwrap();
    conn.pragma_update(None, "user_version", 2).unwrap();
    assert!(
        !has_index(&conn, "plays_song"),
        "the test starts from a v2 file"
    );
    let plays = vec![play(T0, "a", 0), play(T0 + 1, "b", 0)];
    apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
    migrate(&conn).unwrap();
    let version: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(version, SCHEMA_VERSION);
    assert!(has_index(&conn, "plays_song"));
    let (_, ts, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(ts.len(), 2);
}

#[test]
fn a_newer_file_is_left_untouched() {
    let dir = TempDir::new("newer");
    let path = dir.join(FILE_NAME);
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
    }
    let before = std::fs::read(&path).unwrap();
    let err = open(&path).unwrap_err().to_string();
    assert!(err.contains("newer version of Statsify"), "{err}");
    assert!(
        std::fs::read(&path).unwrap() == before,
        "the file was changed"
    );
    assert!(!sidecar(&path, "-wal").exists());
}

#[test]
fn database_errors_are_sentences() {
    let error = |code| {
        db_error(&rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(code),
            None,
        ))
    };
    assert!(error(rusqlite::ffi::SQLITE_BUSY).starts_with("The history database is in use"));
    assert!(
        error(rusqlite::ffi::SQLITE_CORRUPT).starts_with("The history database file is damaged")
    );
    assert!(error(rusqlite::ffi::SQLITE_NOTADB).starts_with("The history database file is damaged"));
    assert!(error(rusqlite::ffi::SQLITE_FULL).starts_with("The disk is full"));
    assert!(error(rusqlite::ffi::SQLITE_READONLY)
        .starts_with("The history database file can't be written to"));
    assert!(error(rusqlite::ffi::SQLITE_IOERR).ends_with(")."));
}

#[test]
fn finishes_an_upgrade_that_was_interrupted() {
    // A version 1 file that already has the extras column.
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(SCHEMA).unwrap();
    conn.pragma_update(None, "user_version", 1).unwrap();
    migrate(&conn).unwrap();
    let version: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(version, SCHEMA_VERSION);
    assert!(has_column(&conn, "accounts", "extras").unwrap());
}

#[test]
fn the_log_is_cut_back_after_a_large_save() {
    let dir = TempDir::new("log-limit");
    let path = dir.join(FILE_NAME);
    let mut conn = open(&path).unwrap();
    let big: Vec<Play> = (0..20_000)
        .map(|i| {
            let mut play = play(T0 + i, &format!("{} {i}", "n".repeat(280)), 0);
            play.album = format!("{} {i}", "b".repeat(280));
            play
        })
        .collect();
    rewrite(&mut conn, "me", &big, 5_000, "r").unwrap();
    let log = sidecar(&path, "-wal");
    let peak = std::fs::metadata(&log).unwrap().len();
    assert!(
        peak > LOG_LIMIT as u64,
        "the test starts with a large log ({peak})"
    );
    apply(
        &mut conn,
        "me",
        &change(false, vec![play(T0 + 50_000, "small", 0)], vec![]),
    )
    .unwrap();
    let after = std::fs::metadata(&log).unwrap().len();
    assert!(after <= LOG_LIMIT as u64, "the log is still {after} bytes");
    assert_eq!(loaded(&conn).len(), 20_001);
}

#[test]
fn survives_reopening_a_file() {
    let dir = TempDir::new("reopen");
    let path = dir.join(FILE_NAME);
    {
        let mut conn = open(&path).unwrap();
        apply(
            &mut conn,
            "me",
            &change(true, vec![play(T0, "a", 0)], vec![]),
        )
        .unwrap();
    }
    let conn = open(&path).unwrap();
    let (_, ts, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(ts.len(), 1);
}

/// A home folder can be named in another encoding.
#[cfg(target_os = "linux")]
#[test]
fn opens_a_file_in_a_folder_whose_name_is_not_unicode() {
    use std::os::unix::ffi::OsStrExt;
    let parent = TempDir::new("not-unicode");
    let db = db_in(&parent.join(std::ffi::OsStr::from_bytes(b"caf\xe9")));
    let saved = db.with(|conn| apply(conn, "me", &change(true, vec![play(T0, "a", 0)], vec![])));
    assert_eq!(saved, Ok(1));
    let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
    assert_eq!(ts.len(), 1);
    db.close();
}

#[test]
fn closing_folds_the_log_into_the_file() {
    let dir = TempDir::new("close");
    let db = db_in(&dir);
    let saved = db.with(|conn| apply(conn, "me", &change(true, vec![play(T0, "a", 0)], vec![])));
    assert_eq!(saved, Ok(1));
    let log = sidecar(&dir.join(FILE_NAME), "-wal");
    assert!(log.exists());
    db.close();
    assert!(!log.exists(), "the log is still there");
    // The next command opens it again.
    let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
    assert_eq!(ts.len(), 1);
    db.close();
}

/// SQLite would take the missing or empty file for a new database and delete the log.
#[test]
fn a_log_without_its_file_is_left_alone() {
    for empty_file in [false, true] {
        let dir = TempDir::new("orphan");
        let path = dir.join(FILE_NAME);
        let log = sidecar(&path, "-wal");
        {
            let mut conn = open(&path).unwrap();
            apply(&mut conn, "me", &change(true, many(0, 50, "kept"), vec![])).unwrap();
            // As after a crash: the log still holds the plays.
            conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)
                .unwrap();
        }
        let file = std::fs::read(&path).unwrap();
        let wal = std::fs::read(&log).unwrap();
        assert!(!wal.is_empty(), "the test starts with plays in the log");
        if empty_file {
            std::fs::write(&path, b"").unwrap();
        } else {
            std::fs::remove_file(&path).unwrap();
        }
        let db = db_in(&dir);
        let err = db.with(|conn| load(conn, "me")).unwrap_err();
        assert!(err.contains("missing or empty, but its log"), "{err}");
        assert!(db
            .with(|conn| apply(conn, "me", &change(true, vec![], vec![])))
            .is_err());
        assert_eq!(std::fs::read(&log).unwrap(), wal, "the log is untouched");
        // Once the file is back, everything is there.
        std::fs::write(&path, &file).unwrap();
        let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 50, "empty file: {empty_file}");
        db.close();
    }
}

/// Closing a connection folds the log into the file, which mustn't happen to a file from a newer
/// Statsify that was ended abruptly.
#[test]
fn a_newer_file_and_its_log_are_left_untouched() {
    let dir = TempDir::new("newer-wal");
    let path = dir.join(FILE_NAME);
    let log = sidecar(&path, "-wal");
    {
        let mut conn = open(&path).unwrap();
        apply(&mut conn, "me", &change(true, many(0, 20, "a"), vec![])).unwrap();
        conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)
            .unwrap();
    }
    let file = std::fs::read(&path).unwrap();
    let wal = std::fs::read(&log).unwrap();
    assert!(!wal.is_empty());
    for _ in 0..2 {
        let db = db_in(&dir);
        let err = db.with(|conn| load(conn, "me")).unwrap_err();
        assert!(err.contains("newer version of Statsify"), "{err}");
        let save = db.with(|conn| apply(conn, "me", &change(false, many(99, 1, "b"), vec![])));
        assert!(save.is_err());
        db.close();
        assert_eq!(std::fs::read(&path).unwrap(), file, "the file was changed");
        assert_eq!(std::fs::read(&log).unwrap(), wal, "the log was changed");
    }
}

#[cfg(unix)]
#[test]
fn a_file_deleted_while_open_is_written_again() {
    for with_log in [true, false] {
        let dir = TempDir::new("deleted");
        let path = dir.join(FILE_NAME);
        let db = db_in(&dir);
        db.with(|conn| apply(conn, "me", &change(true, many(0, 40, "a"), vec![])))
            .unwrap();
        std::fs::remove_file(&path).unwrap();
        if with_log {
            let _ = std::fs::remove_file(sidecar(&path, "-wal"));
            let _ = std::fs::remove_file(sidecar(&path, "-shm"));
        }
        db.with(|conn| apply(conn, "me", &change(false, many(100, 2, "b"), vec![])))
            .unwrap();
        db.close();
        let again = db_in(&dir);
        let (_, ts, ..) = decode(&again.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 42, "log deleted too: {with_log}");
        let integrity: String = again
            .with(|conn| Ok(conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(integrity, "ok");
        again.close();
    }
}

#[cfg(unix)]
#[test]
fn a_file_replaced_while_open_is_the_one_used() {
    let dir = TempDir::new("replaced");
    let path = dir.join(FILE_NAME);
    let backup = dir.join("backup.sqlite3");
    let db = db_in(&dir);
    db.with(|conn| apply(conn, "me", &change(true, many(0, 30, "a"), vec![])))
        .unwrap();
    db.close();
    std::fs::copy(&path, &backup).unwrap();
    db.with(|conn| apply(conn, "me", &change(false, many(100, 5, "b"), vec![])))
        .unwrap();
    // The replaced file's log stays where it was.
    std::fs::rename(&backup, &path).unwrap();
    let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
    assert_eq!(ts.len(), 30, "the history of the file now in place");
    db.with(|conn| apply(conn, "me", &change(false, many(200, 1, "c"), vec![])))
        .unwrap();
    db.close();
    let again = db_in(&dir);
    let (_, ts, ..) = decode(&again.with(|conn| load(conn, "me")).unwrap());
    assert_eq!(ts.len(), 31);
    let integrity: String = again
        .with(|conn| Ok(conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(integrity, "ok");
    again.close();
}

#[cfg(unix)]
#[test]
fn a_log_deleted_while_open_is_folded_in_first() {
    let dir = TempDir::new("log-deleted");
    let path = dir.join(FILE_NAME);
    let db = db_in(&dir);
    db.with(|conn| apply(conn, "me", &change(true, many(0, 25, "a"), vec![])))
        .unwrap();
    std::fs::remove_file(sidecar(&path, "-wal")).unwrap();
    db.with(|conn| apply(conn, "me", &change(false, many(100, 1, "b"), vec![])))
        .unwrap();
    // As if killed here: the file and the new log must hold all 26 plays.
    let file = std::fs::read(&path).unwrap();
    let wal = std::fs::read(sidecar(&path, "-wal")).unwrap_or_default();
    db.close();
    let copies = TempDir::new("log-deleted-copy");
    let copy = copies.join(FILE_NAME);
    std::fs::write(&copy, file).unwrap();
    std::fs::write(sidecar(&copy, "-wal"), wal).unwrap();
    let conn = open(&copy).unwrap();
    assert_eq!(loaded(&conn).len(), 26);
}

#[test]
fn a_full_disk_refuses_a_save_and_keeps_the_history() {
    let dir = TempDir::new("full");
    let mut conn = open(&dir.join(FILE_NAME)).unwrap();
    apply(&mut conn, "me", &change(true, many(0, 100, "a"), vec![])).unwrap();
    let before = loaded(&conn);
    let pages: i64 = conn
        .query_row("PRAGMA page_count", [], |r| r.get(0))
        .unwrap();
    // A database not allowed to grow fails as on a full disk.
    conn.pragma_update(None, "max_page_count", pages).unwrap();
    let big: Vec<Play> = (0..5_000)
        .map(|i| {
            play(
                T0 + 1_000 + i,
                &format!("{} {i}", "long name ".repeat(20)),
                0,
            )
        })
        .collect();
    let err = apply(&mut conn, "me", &change(false, big.clone(), vec![])).unwrap_err();
    assert!(err.to_string().starts_with("The disk is full"), "{err}");
    assert_eq!(loaded(&conn), before);
    // A rewrite in parts is refused as a whole when it is finished.
    let all = [many(0, 100, "a"), big.clone()].concat();
    let err = rewrite(&mut conn, "me", &all, 1_000, "r").unwrap_err();
    assert!(err.to_string().starts_with("The disk is full"), "{err}");
    assert_eq!(loaded(&conn), before);
    conn.pragma_update(None, "max_page_count", 1_000_000)
        .unwrap();
    assert_eq!(rewrite(&mut conn, "me", &all, 1_000, "r").unwrap(), 5_100);
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
}

#[test]
fn a_long_lock_by_another_program_refuses_saves_until_it_ends() {
    let dir = TempDir::new("locked");
    let path = dir.join(FILE_NAME);
    let mut conn = open(&path).unwrap();
    apply(&mut conn, "me", &change(true, many(0, 10, "a"), vec![])).unwrap();
    conn.busy_timeout(Duration::from_millis(100)).unwrap();
    let other = Connection::open(&path).unwrap();
    other
        .execute_batch("BEGIN IMMEDIATE; DELETE FROM plays;")
        .unwrap();
    let err = apply(&mut conn, "me", &change(false, many(50, 1, "b"), vec![])).unwrap_err();
    assert!(
        err.to_string()
            .starts_with("The history database is in use by another program"),
        "{err}"
    );
    assert_eq!(loaded(&conn).len(), 10, "readers see the last commit");
    assert!(delete(&mut conn, "me").is_err());
    other.execute_batch("ROLLBACK;").unwrap();
    assert_eq!(
        apply(&mut conn, "me", &change(false, many(50, 1, "b"), vec![])).unwrap(),
        11
    );
}

#[test]
fn opens_a_file_in_a_folder_with_a_unicode_name() {
    let dir = TempDir::new("Música 音楽 🎵 Ünïcödé");
    let db = db_in(&dir);
    let saved = db.with(|conn| apply(conn, "me", &change(true, many(0, 3, "a"), vec![])));
    assert_eq!(saved, Ok(3));
    db.close();
    let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
    assert_eq!(ts.len(), 3);
    db.close();
}

/// Root writes to read-only files, so permission tests mean something only for a normal user.
#[cfg(unix)]
fn writes_ignore_permissions(dir: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    let probe = dir.join("probe");
    std::fs::write(&probe, b"x").unwrap();
    std::fs::set_permissions(&probe, std::fs::Permissions::from_mode(0o444)).unwrap();
    let ignored = std::fs::OpenOptions::new().write(true).open(&probe).is_ok();
    std::fs::remove_file(&probe).unwrap();
    ignored
}

/// A connection opened while the file was read-only stays read-only.
#[cfg(unix)]
#[test]
fn a_read_only_file_is_saved_to_once_it_is_writable_again() {
    use std::os::unix::fs::PermissionsExt;
    let dir = TempDir::new("read-only");
    if writes_ignore_permissions(&dir) {
        return;
    }
    let path = dir.join(FILE_NAME);
    let db = db_in(&dir);
    db.with(|conn| apply(conn, "me", &change(true, many(0, 10, "a"), vec![])))
        .unwrap();
    db.close();
    let mode = |m| std::fs::set_permissions(&path, std::fs::Permissions::from_mode(m)).unwrap();
    mode(0o444);
    let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
    assert_eq!(ts.len(), 10, "a read-only file still shows its history");
    let err = db
        .with(|conn| apply(conn, "me", &change(false, many(50, 1, "b"), vec![])))
        .unwrap_err();
    assert!(
        err.starts_with("The history database file can't be written to"),
        "{err}"
    );
    mode(0o644);
    let saved = db.with(|conn| apply(conn, "me", &change(false, many(50, 1, "b"), vec![])));
    assert_eq!(saved, Ok(11));
    db.close();
}

#[cfg(unix)]
#[test]
fn a_read_only_or_missing_folder_is_retried_once_it_is_fixed() {
    use std::os::unix::fs::PermissionsExt;
    let parent = TempDir::new("read-only-folder");
    if writes_ignore_permissions(&parent) {
        return;
    }
    let dir = parent.join("data");
    let db = db_in(&dir);
    db.with(|conn| apply(conn, "me", &change(true, many(0, 10, "a"), vec![])))
        .unwrap();
    db.close();
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
    let err = db.with(|conn| load(conn, "me"));
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
    let err = err.unwrap_err();
    assert!(err.starts_with("The history database"), "{err}");
    let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
    assert_eq!(ts.len(), 10);
    db.close();
    // Now the folder can't be created.
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::set_permissions(&*parent, std::fs::Permissions::from_mode(0o555)).unwrap();
    let err = db.with(|conn| load(conn, "me"));
    std::fs::set_permissions(&*parent, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(err
        .unwrap_err()
        .starts_with("Couldn't create the history folder"));
    assert!(db.with(|conn| load(conn, "me")).unwrap().is_empty());
    db.close();
}
