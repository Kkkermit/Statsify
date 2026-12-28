//! Files written by released versions of Statsify open with everything they held.

use rusqlite::config::DbConfig;

use super::super::database::SCHEMA_VERSION;
use super::*;

/// The schema exactly as Statsify 1.0.0 to 1.1.1 created it (version 2).
const SCHEMA_V2: &str = r#"
CREATE TABLE IF NOT EXISTS accounts (
    owner         TEXT PRIMARY KEY NOT NULL,   -- Spotify user id
    sources       TEXT NOT NULL DEFAULT '[]',  -- JSON: where this history came from
    podcast_ms    INTEGER NOT NULL DEFAULT 0,  -- podcast listening (not stored per play)
    podcast_plays INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,            -- unix ms
    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON: podcast and audiobook plays per show (v2)
);
CREATE TABLE IF NOT EXISTS songs (
    id          INTEGER PRIMARY KEY,
    uri         TEXT NOT NULL DEFAULT '',      -- spotify:track:..., '' when unknown
    name        TEXT NOT NULL,
    artist      TEXT NOT NULL,
    album       TEXT NOT NULL,
    image       TEXT,                          -- album artwork URL, when known
    duration_ms INTEGER                        -- track length, when known
);
CREATE UNIQUE INDEX IF NOT EXISTS songs_identity ON songs (uri, name, artist, album);
CREATE TABLE IF NOT EXISTS plays (
    id        INTEGER PRIMARY KEY,
    owner     TEXT NOT NULL REFERENCES accounts (owner) ON DELETE CASCADE,
    ended_at  INTEGER NOT NULL,                -- unix ms when the play ended
    ms_played INTEGER NOT NULL,
    song_id   INTEGER NOT NULL REFERENCES songs (id),
    flags     INTEGER NOT NULL DEFAULT 0,      -- 1 skipped, 2 shuffle, 4 offline, 8 incognito,
                                               -- 16 estimated length, 32 played to the end
    platform  TEXT,
    country   TEXT
);
CREATE INDEX IF NOT EXISTS plays_owner_time ON plays (owner, ended_at);
"#;

/// The schema exactly as Statsify 1.2.0 to 1.2.2 created it (version 3).
const SCHEMA_V3: &str = r#"
CREATE TABLE IF NOT EXISTS accounts (
    owner         TEXT PRIMARY KEY NOT NULL,   -- Spotify user id
    sources       TEXT NOT NULL DEFAULT '[]',  -- JSON: where this history came from
    podcast_ms    INTEGER NOT NULL DEFAULT 0,  -- podcast listening (not stored per play)
    podcast_plays INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,            -- unix ms
    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON: podcast and audiobook plays per show (v2)
);
CREATE TABLE IF NOT EXISTS songs (
    id          INTEGER PRIMARY KEY,
    uri         TEXT NOT NULL DEFAULT '',      -- spotify:track:..., '' when unknown
    name        TEXT NOT NULL,
    artist      TEXT NOT NULL,
    album       TEXT NOT NULL,
    image       TEXT,                          -- album artwork URL, when known
    duration_ms INTEGER                        -- track length, when known
);
CREATE UNIQUE INDEX IF NOT EXISTS songs_identity ON songs (uri, name, artist, album);
CREATE TABLE IF NOT EXISTS plays (
    id        INTEGER PRIMARY KEY,
    owner     TEXT NOT NULL REFERENCES accounts (owner) ON DELETE CASCADE,
    ended_at  INTEGER NOT NULL,                -- unix ms when the play ended
    ms_played INTEGER NOT NULL,
    song_id   INTEGER NOT NULL REFERENCES songs (id),
    flags     INTEGER NOT NULL DEFAULT 0,      -- 1 skipped, 2 shuffle, 4 offline, 8 incognito,
                                               -- 16 estimated length, 32 played to the end
    platform  TEXT,
    country   TEXT
);
CREATE INDEX IF NOT EXISTS plays_owner_time ON plays (owner, ended_at);
-- Removing a song makes SQLite check that no play refers to it (the foreign key): without this
-- index, by reading every play (v3).
CREATE INDEX IF NOT EXISTS plays_song ON plays (song_id);
"#;

/// A row of the songs table: (uri, name, artist, album, image, duration_ms).
type StoredSong = (String, String, String, String, Option<String>, Option<i64>);
/// A row of the plays table, its song as an index: (owner, ended_at, ms_played, song, flags,
/// platform, country).
type StoredPlay = (
    &'static str,
    i64,
    i64,
    usize,
    i64,
    Option<&'static str>,
    Option<&'static str>,
);
/// A row of the accounts table: (owner, sources, podcast_ms, podcast_plays, updated_at, extras).
type StoredAccount = (&'static str, &'static str, i64, i64, i64, &'static str);

struct StoredHistory {
    accounts: Vec<StoredAccount>,
    songs: Vec<StoredSong>,
    plays: Vec<StoredPlay>,
}

/// Several accounts with what real ones hold: songs without a URI, artwork or length, names of every
/// kind, repeated plays, podcasts, every kind of source, and an account without plays.
fn stored_history() -> StoredHistory {
    let uris = [
        "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
        "",
        "spotify:track:0000000000000000000002",
    ];
    let names = [
        "Song",
        "Ünïcödé 曲",
        "🎵 emoji 🎶",
        "\"quoted\" & <b>tags</b>",
        "O'Brien; DROP TABLE plays;--",
    ];
    let songs: Vec<StoredSong> = (0..240)
        .map(|i| {
            let name = if i == 7 {
                "é".repeat(150)
            } else {
                format!("{} {i}", names[i % names.len()])
            };
            let image =
                (i % 3 != 0).then(|| format!("https://i.scdn.co/image/ab67616d0000b273{i:024}"));
            let duration = match i % 5 {
                0 => None,
                // 1.0 to 1.1 kept any positive length.
                4 if i == 9 => Some(i64::MAX),
                _ => Some(120_000 + i as i64 * 997),
            };
            // Spotify's URIs, and none for local files and some exports.
            let uri = match uris[i % uris.len()] {
                _ if i % 4 == 1 => String::new(),
                "" => String::new(),
                uri => format!("{uri}{i}"),
            };
            (
                uri,
                name,
                format!("Artist {}", i % 37),
                format!("Album {}", i % 61),
                image,
                duration,
            )
        })
        .collect();
    let mut random = Random(0xF17E_5EED);
    let mut plays: Vec<StoredPlay> = Vec::new();
    for (owner, n, used) in [("alice", 3_000, 240), ("bob", 600, 120)] {
        for _ in 0..n {
            let at = 1_420_070_400_000 + random.below(300_000_000_000) as i64;
            let platform = [
                None,
                Some("windows"),
                Some("Android OS 14 API 34"),
                Some("iOS 17.4 (iPhone15,2)"),
            ][random.below(4) as usize];
            let country = [None, Some("GB"), Some("SE")][random.below(3) as usize];
            let play = (
                owner,
                at,
                random.below(400_000) as i64,
                random.below(used) as usize,
                random.below(64) as i64,
                platform,
                country,
            );
            plays.push(play);
            if random.below(50) == 0 {
                plays.push(play);
            }
        }
    }
    // Every song has a play, as each version removed those without.
    for i in 0..songs.len() {
        plays.push((
            "alice",
            1_600_000_000_000 + i as i64,
            31_000,
            i,
            16,
            None,
            None,
        ));
    }
    let accounts = vec![
        (
            "alice",
            r#"[{"kind":"extended","label":"Extended streaming history","plays":3000,"importedAt":1700000000000},{"kind":"api","label":"Tracked by this app","plays":240,"importedAt":1700000500000}]"#,
            7_200_000,
            3,
            1_700_000_500_000,
            r#"{"podcasts":{"shows":[{"n":"The Daily","k":"podcast"},{"n":"A Book","k":"audiobook"}],"plays":[[28333333,1800000,0],[28333400,3600000,1]]}}"#,
        ),
        (
            "bob",
            r#"[{"kind":"account","label":"Account data","plays":600,"importedAt":1690000000000}]"#,
            0,
            0,
            1_690_000_000_000,
            "{}",
        ),
        ("carol", "[]", 0, 0, 1_680_000_000_000, "{}"),
    ];
    StoredHistory {
        accounts,
        songs,
        plays,
    }
}

/// Make a history file as the releases with schema `version` did. With `log`, the app ended without
/// closing the database, so the later plays are only in the write-ahead log.
fn write_file(path: &Path, version: i32, data: &StoredHistory, log: bool) {
    let conn = Connection::open(path).unwrap();
    conn.busy_timeout(Duration::from_secs(5)).unwrap();
    // 1.0 to 1.1 switched to WAL before creating the schema, 1.2 after.
    if version == 2 {
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        conn.pragma_update(None, "synchronous", "NORMAL").unwrap();
    }
    conn.pragma_update(None, "foreign_keys", "ON").unwrap();
    let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate).unwrap();
    tx.execute_batch(if version == 2 { SCHEMA_V2 } else { SCHEMA_V3 })
        .unwrap();
    tx.pragma_update(None, "user_version", version).unwrap();
    tx.commit().unwrap();
    if version == 3 {
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        conn.pragma_update(None, "synchronous", "NORMAL").unwrap();
    }
    for a in &data.accounts {
        conn.execute(
            "INSERT INTO accounts (owner, sources, podcast_ms, podcast_plays, updated_at, extras) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![a.0, a.1, a.2, a.3, a.4, a.5],
        )
        .unwrap();
    }
    let mut ids = Vec::new();
    for s in &data.songs {
        ids.push(
            conn.query_row(
                "INSERT INTO songs (uri, name, artist, album, image, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
                params![s.0, s.1, s.2, s.3, s.4, s.5],
                |r| r.get::<_, i64>(0),
            )
            .unwrap(),
        );
    }
    let half = data.plays.len() / 2;
    for (k, p) in data.plays.iter().enumerate() {
        if log && k == half {
            conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                .unwrap();
        }
        conn.execute(
            "INSERT INTO plays (owner, ended_at, ms_played, song_id, flags, platform, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![p.0, p.1, p.2, ids[p.3], p.4, p.5, p.6],
        )
        .unwrap();
    }
    if log {
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)
            .unwrap();
    }
}

/// A play as it should load: (ended_at, ms_played, name, artist, album, uri, image, duration_ms,
/// flags, platform, country).
type FullPlay = (
    i64,
    u32,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    Option<i64>,
    u8,
    Option<String>,
    Option<String>,
);

fn expected(data: &StoredHistory, owner: &str) -> Vec<FullPlay> {
    let mut plays: Vec<FullPlay> = data
        .plays
        .iter()
        .filter(|p| p.0 == owner)
        .map(|p| {
            let s = &data.songs[p.3];
            (
                p.1,
                p.2 as u32,
                s.1.clone(),
                s.2.clone(),
                s.3.clone(),
                (!s.0.is_empty()).then(|| s.0.clone()),
                s.4.clone(),
                s.5,
                p.4 as u8,
                p.5.map(Into::into),
                p.6.map(Into::into),
            )
        })
        .collect();
    // A stable sort: plays at the same moment load in the order they were saved.
    plays.sort_by_key(|p| p.0);
    plays
}

fn loaded_from(blob: &[u8]) -> Vec<FullPlay> {
    let (header, ts, ms, tr, flags, platform, country) = decode(blob);
    let text = |v: &serde_json::Value| v.as_str().map(String::from);
    (0..ts.len())
        .map(|i| {
            let t = &header["tracks"][tr[i] as usize];
            (
                ts[i] as i64,
                ms[i],
                text(&t[0]).unwrap(),
                text(&header["artists"][t[1].as_u64().unwrap() as usize]).unwrap(),
                text(&header["albums"][t[2].as_u64().unwrap() as usize]).unwrap(),
                text(&t[3]),
                text(&t[4]),
                t[5].as_i64(),
                flags[i],
                text(&header["platforms"][platform[i] as usize]),
                text(&header["countries"][country[i] as usize]),
            )
        })
        .collect()
}

#[test]
fn files_from_every_released_schema_open_with_everything_kept() {
    let data = stored_history();
    for (version, log) in [(2, false), (2, true), (3, false), (3, true)] {
        let dir = TempDir::new("older");
        let path = dir.join(FILE_NAME);
        write_file(&path, version, &data, log);
        assert_eq!(sidecar(&path, "-wal").exists(), log);
        let db = db_in(&dir);
        for stored in &data.accounts {
            let owner = stored.0;
            let blob = db.with(|conn| load(conn, owner)).unwrap();
            let (header, ..) = decode(&blob);
            assert_eq!(
                loaded_from(&blob),
                expected(&data, owner),
                "{owner}, version {version}, log {log}"
            );
            let sources: serde_json::Value = serde_json::from_str(stored.1).unwrap();
            let extras: serde_json::Value = serde_json::from_str(stored.5).unwrap();
            assert_eq!(header["sources"], sources);
            assert_eq!(header["extras"], extras);
            assert_eq!(
                (
                    header["podcastMs"].as_i64(),
                    header["podcastPlays"].as_i64(),
                    header["updatedAt"].as_i64()
                ),
                (Some(stored.2), Some(stored.3), Some(stored.4))
            );
        }
        let (version_now, integrity): (i32, String) = db
            .with(|conn| {
                let v = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
                let i = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
                Ok((v, i))
            })
            .unwrap();
        assert_eq!((version_now, integrity.as_str()), (SCHEMA_VERSION, "ok"));
        assert_eq!(
            db.with(|conn| Ok(counts(conn)?)).unwrap(),
            (data.plays.len() as u64, data.songs.len() as u64)
        );
        // The UI's next save, computed from what it loaded.
        let bob = expected(&data, "bob").len() as u64;
        let mut next = change(false, vec![play(1_700_000_600_000, "new", 0)], vec![]);
        next.expect = Some(Expect {
            plays: bob,
            updated_at: 1_690_000_000_000.0,
        });
        assert_eq!(db.with(|conn| apply(conn, "bob", &next)), Ok(bob + 1));
        db.close();
        assert!(!sidecar(&path, "-wal").exists());
        let again = db_in(&dir);
        assert_eq!(
            loaded_from(&again.with(|conn| load(conn, "alice")).unwrap()),
            expected(&data, "alice")
        );
        again.close();
    }
}
