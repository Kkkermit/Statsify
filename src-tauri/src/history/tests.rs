//! Saving, loading, staging and erasing. The file itself is tested in `database_file.rs`, and files
//! written by released versions in `older_versions.rs`.

mod database_file;
mod older_versions;

use std::path::{Path, PathBuf};
use std::time::Duration;

use super::database::{has_column, migrate, open, sidecar};
use super::*;
use crate::temp_dir::TempDir;

fn db_in(dir: &Path) -> HistoryDb {
    let db = HistoryDb::new();
    db.set_path(dir.join(FILE_NAME));
    db
}

fn in_memory() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    conn
}

fn play(ts: i64, name: &str, flags: u8) -> Play {
    Play {
        ended_at: ts as f64,
        ms_played: 180_000.0,
        name: name.into(),
        artist: "Artist".into(),
        album: "Album".into(),
        uri: Some(format!("spotify:track:{name}")),
        flags,
        platform: Some("windows".into()),
        country: Some("GB".into()),
        image: None,
        duration_ms: None,
    }
}

fn meta() -> Meta {
    Meta {
        sources: serde_json::json!([{ "kind": "api", "label": "Tracked by this app", "plays": 1, "importedAt": 1 }]),
        podcast_ms: 5.0,
        podcast_plays: 1.0,
        updated_at: 7.0,
        extras: Some(
            serde_json::json!({ "podcasts": { "shows": [{ "n": "Show", "k": "podcast" }], "plays": [[28000000, 5, 0]] } }),
        ),
    }
}

fn change(replace: bool, insert: Vec<Play>, delete: Vec<Play>) -> Change {
    Change {
        replace,
        insert,
        delete,
        meta: meta(),
        staged: None,
        expect: None,
    }
}

type Decoded = (
    serde_json::Value,
    Vec<f64>,
    Vec<u32>,
    Vec<u32>,
    Vec<u8>,
    Vec<u8>,
    Vec<u8>,
);

/// Decode the binary blob the way the UI does.
fn decode(blob: &[u8]) -> Decoded {
    assert_eq!(&blob[0..4], MAGIC);
    let len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
    let header: serde_json::Value = serde_json::from_slice(&blob[8..8 + len]).unwrap();
    let n = header["n"].as_u64().unwrap() as usize;
    let mut off = 8 + len;
    assert_eq!(off % 8, 0, "columns must be 8-byte aligned");
    let ts = (0..n)
        .map(|i| f64::from_le_bytes(blob[off + i * 8..off + i * 8 + 8].try_into().unwrap()))
        .collect();
    off += n * 8;
    let ms = (0..n)
        .map(|i| u32::from_le_bytes(blob[off + i * 4..off + i * 4 + 4].try_into().unwrap()))
        .collect();
    off += n * 4;
    let tr = (0..n)
        .map(|i| u32::from_le_bytes(blob[off + i * 4..off + i * 4 + 4].try_into().unwrap()))
        .collect();
    off += n * 4;
    let flags = blob[off..off + n].to_vec();
    let platform = blob[off + n..off + 2 * n].to_vec();
    let country = blob[off + 2 * n..off + 3 * n].to_vec();
    assert_eq!(blob.len(), off + 3 * n);
    (header, ts, ms, tr, flags, platform, country)
}

const T0: i64 = 1_700_000_000_000;

#[test]
fn no_history_is_an_empty_blob() {
    assert!(load(&in_memory(), "me").unwrap().is_empty());
}

#[test]
fn saves_and_loads_sorted_with_shared_tables() {
    let mut conn = in_memory();
    let plays = apply(
        &mut conn,
        "me",
        &change(
            true,
            vec![
                play(T0 + 2_000, "b", 1),
                play(T0, "a", 0),
                play(T0 + 1_000, "a", 32),
            ],
            vec![],
        ),
    )
    .unwrap();
    assert_eq!(plays, 3);
    let (header, ts, ms, tr, flags, platform, country) = decode(&load(&conn, "me").unwrap());
    assert_eq!(
        ts,
        vec![T0 as f64, (T0 + 1_000) as f64, (T0 + 2_000) as f64]
    );
    assert_eq!(ms, vec![180_000; 3]);
    assert_eq!(tr, vec![0, 0, 1], "the same song shares one track entry");
    assert_eq!(flags, vec![0, 32, 1]);
    assert_eq!(platform, vec![0, 0, 0]);
    assert_eq!(country, vec![0, 0, 0]);
    assert_eq!(header["tracks"][0][0], "a");
    assert_eq!(header["tracks"][0][3], "spotify:track:a");
    assert_eq!(header["artists"], serde_json::json!(["Artist"]));
    assert_eq!(header["countries"], serde_json::json!(["GB"]));
    assert_eq!(header["sources"][0]["kind"], "api");
    assert_eq!(header["podcastMs"], 5);
    assert_eq!(header["extras"]["podcasts"]["shows"][0]["n"], "Show");
    assert_eq!(header["extras"]["podcasts"]["plays"][0][1], 5);
}

#[test]
fn keeps_extras_optional_and_objects_only() {
    let mut conn = in_memory();
    let mut c = change(true, vec![play(T0, "a", 0)], vec![]);
    c.meta.extras = None;
    apply(&mut conn, "new", &c).unwrap();
    let (header, ..) = decode(&load(&conn, "new").unwrap());
    assert_eq!(header["extras"], serde_json::json!({}));
    // What is stored is kept by a save that leaves the extras out.
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "a", 0)], vec![]),
    )
    .unwrap();
    apply(&mut conn, "me", &c).unwrap();
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["extras"]["podcasts"]["shows"][0]["n"], "Show");
    c.meta.extras = Some(serde_json::json!([1, 2]));
    assert!(apply(&mut conn, "me", &c).is_err());
    c.meta.extras = Some(serde_json::json!({ "big": "x".repeat(MAX_EXTRAS) }));
    assert!(apply(&mut conn, "me", &c).is_err());
}

/// The foreign key makes SQLite look for plays of every song removed. Without an index, a rewrite
/// of 200k plays that drops 20k songs takes most of a minute.
#[test]
fn plays_of_a_song_are_found_through_an_index() {
    let conn = in_memory();
    let plan: String = conn
        .query_row(
            "EXPLAIN QUERY PLAN SELECT 1 FROM plays WHERE song_id = ?1",
            [1],
            |r| r.get(3),
        )
        .unwrap();
    assert!(plan.contains("plays_song"), "{plan}");
}

#[test]
fn plays_load_in_index_order_without_sorting() {
    let conn = in_memory();
    let mut stmt = conn
        .prepare(
            "EXPLAIN QUERY PLAN SELECT ended_at, ms_played, song_id, flags, platform, country
             FROM plays WHERE owner = ?1 ORDER BY ended_at, id",
        )
        .unwrap();
    let plan: Vec<String> = stmt
        .query_map(["me"], |r| r.get(3))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(
        plan.iter().any(|p| p.contains("plays_owner_time")),
        "{plan:?}"
    );
    assert!(!plan.iter().any(|p| p.contains("TEMP B-TREE")), "{plan:?}");
}

#[test]
fn saves_that_remove_plays_also_remove_unused_songs() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "a", 0), play(T0 + 1, "b", 0)], vec![]),
    )
    .unwrap();
    apply(
        &mut conn,
        "me",
        &change(
            true,
            vec![play(T0 + 1, "b", 0), play(T0 + 2, "c", 0)],
            vec![],
        ),
    )
    .unwrap();
    assert_eq!(counts(&conn).unwrap(), (2, 2));
    apply(
        &mut conn,
        "me",
        &change(false, vec![], vec![play(T0 + 2, "c", 0)]),
    )
    .unwrap();
    assert_eq!(counts(&conn).unwrap(), (1, 1));
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["tracks"][0][0], "b");
}

#[test]
fn applies_inserts_and_deletes_incrementally() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(
            true,
            vec![play(T0, "a", 0), play(T0, "a", 0), play(T0 + 1, "b", 0)],
            vec![],
        ),
    )
    .unwrap();
    // One of two identical plays goes, a new one comes.
    let plays = apply(
        &mut conn,
        "me",
        &change(false, vec![play(T0 + 5, "c", 0)], vec![play(T0, "a", 0)]),
    )
    .unwrap();
    assert_eq!(plays, 3);
    let (header, ts, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(ts, vec![T0 as f64, (T0 + 1) as f64, (T0 + 5) as f64]);
    assert_eq!(header["tracks"].as_array().unwrap().len(), 3);
    // Deleting something that isn't there is a no-op.
    assert_eq!(
        apply(
            &mut conn,
            "me",
            &change(false, vec![], vec![play(T0 + 99, "zzz", 0)])
        )
        .unwrap(),
        3
    );
}

#[test]
fn replace_drops_old_plays_but_keeps_other_accounts() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "a", 0)], vec![]),
    )
    .unwrap();
    apply(
        &mut conn,
        "you",
        &change(true, vec![play(T0, "a", 0)], vec![]),
    )
    .unwrap();
    assert_eq!(
        apply(
            &mut conn,
            "me",
            &change(true, vec![play(T0 + 1, "b", 0)], vec![])
        )
        .unwrap(),
        1
    );
    let (_, ts, ..) = decode(&load(&conn, "you").unwrap());
    assert_eq!(ts.len(), 1);
}

#[test]
fn fills_in_artwork_and_length_later() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "a", 0)], vec![]),
    )
    .unwrap();
    let mut with_art = play(T0 + 1, "a", 16);
    with_art.image = Some("https://i.scdn.co/image/x".into());
    with_art.duration_ms = Some(201_000.0);
    apply(&mut conn, "me", &change(false, vec![with_art], vec![])).unwrap();
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["tracks"].as_array().unwrap().len(), 1);
    assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/x");
    assert_eq!(header["tracks"][0][5], 201_000);
}

#[test]
fn delete_removes_an_account_and_orphaned_songs() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "mine", 0)], vec![]),
    )
    .unwrap();
    apply(
        &mut conn,
        "you",
        &change(true, vec![play(T0, "yours", 0)], vec![]),
    )
    .unwrap();
    delete(&mut conn, "me").unwrap();
    assert!(load(&conn, "me").unwrap().is_empty());
    assert_eq!(counts(&conn).unwrap(), (1, 1));
}

#[test]
fn rejects_bad_input_without_partial_writes() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "a", 0)], vec![]),
    )
    .unwrap();
    assert!(apply(&mut conn, "", &change(false, vec![], vec![])).is_err());
    assert!(apply(&mut conn, "me\n", &change(false, vec![], vec![])).is_err());
    let mut bad = play(T0, "b", 0);
    bad.ended_at = f64::NAN;
    assert!(apply(
        &mut conn,
        "me",
        &change(false, vec![play(T0 + 1, "ok", 0), bad], vec![])
    )
    .is_err());
    let mut old = play(T0, "b", 0);
    old.ended_at = 0.0;
    assert!(apply(&mut conn, "me", &change(false, vec![old], vec![])).is_err());
    let (_, ts, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(ts.len(), 1, "a rejected save changes nothing");
}

#[test]
fn clips_long_text_on_a_char_boundary() {
    let mut conn = in_memory();
    let mut long = play(T0, "x", 0);
    long.name = "é".repeat(400);
    apply(&mut conn, "me", &change(true, vec![long], vec![])).unwrap();
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert!(header["tracks"][0][0].as_str().unwrap().len() <= MAX_TEXT);
}

/// Which of the database file and its write-ahead log still holds `secret`.
fn file_holding(path: &Path, secret: &str) -> Option<PathBuf> {
    [path.to_path_buf(), sidecar(path, "-wal")]
        .into_iter()
        .find(|file| {
            let bytes = std::fs::read(file).unwrap_or_default();
            bytes.windows(secret.len()).any(|w| w == secret.as_bytes())
        })
}

#[test]
fn erasing_leaves_no_trace_in_the_files() {
    let dir = TempDir::new("erase");
    let path = dir.join(FILE_NAME);
    let mut conn = open(&path).unwrap();
    let secret = "Erase me completely";
    let plays = (0..2_000)
        .map(|i| play(T0 + i, &format!("{secret} {i}"), 0))
        .collect();
    apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
    delete(&mut conn, "me").unwrap();
    assert_eq!(file_holding(&path, secret), None, "erased plays are left");
}

/// An erase can delete the plays and then fail to clean the files (a full disk, another program
/// writing). Trying again finds nothing to delete, but must still clean them.
#[test]
fn erasing_again_cleans_up_what_a_failed_erase_left() {
    let dir = TempDir::new("erase-retry");
    let path = dir.join(FILE_NAME);
    let mut conn = open(&path).unwrap();
    let secret = "Erase me on the second try";
    let plays = (0..2_000)
        .map(|i| play(T0 + i, &format!("{secret} {i}"), 0))
        .collect();
    apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
    // The first try: its clean-up never ran.
    erase(&mut conn, "me").unwrap();
    assert!(load(&conn, "me").unwrap().is_empty());
    assert!(
        file_holding(&path, secret).is_some(),
        "the test starts with erased plays left in the files"
    );
    delete(&mut conn, "me").unwrap();
    assert_eq!(file_holding(&path, secret), None, "erased plays are left");
}

#[test]
fn an_account_without_plays_loads_as_an_empty_history() {
    let mut conn = in_memory();
    apply(&mut conn, "me", &change(true, vec![], vec![])).unwrap();
    let blob = load(&conn, "me").unwrap();
    let (header, ts, ..) = decode(&blob);
    assert_eq!((header["n"].as_u64(), ts.len()), (Some(0), 0));
    assert_eq!(header["tracks"], serde_json::json!([]));
}

#[test]
fn columns_start_aligned_whatever_the_header_length() {
    let mut lengths = std::collections::HashSet::new();
    for pad in 0..16 {
        let mut conn = in_memory();
        let mut c = change(true, vec![play(T0, "a", 0), play(T0 + 1, "b", 3)], vec![]);
        c.meta.sources = serde_json::json!([{ "label": "x".repeat(pad) }]);
        apply(&mut conn, "me", &c).unwrap();
        let blob = load(&conn, "me").unwrap();
        // `decode` checks the alignment and every length.
        let (header, ts, _, tr, flags, ..) = decode(&blob);
        assert_eq!(header["sources"][0]["label"], "x".repeat(pad));
        assert_eq!((ts.len(), tr, flags), (2, vec![0, 1], vec![0, 3]));
        let header_len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
        let json = &blob[8..8 + header_len];
        lengths.insert((json.iter().rposition(|&b| b != b' ').unwrap() + 1) % 8);
    }
    assert_eq!(lengths.len(), 8, "every amount of padding was tried");
}

#[test]
fn platform_and_country_tables_hold_at_most_255_names() {
    let mut conn = in_memory();
    let plays = (0..300)
        .map(|i| {
            let mut play = play(T0 + i, "a", 0);
            play.platform = Some(format!("platform {i}"));
            if i % 2 == 0 {
                play.country = Some(String::new());
            }
            play
        })
        .collect();
    apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
    let (header, _, _, _, _, platform, country) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["platforms"].as_array().unwrap().len(), 255);
    assert_eq!(header["platforms"][254], "platform 254");
    assert_eq!(&platform[..3], &[0, 1, 2]);
    assert!(platform[255..].iter().all(|&p| p == UNKNOWN));
    // An empty country is no country.
    assert_eq!(country[0], UNKNOWN);
    assert_eq!(header["countries"][country[1] as usize], "GB");
}

#[test]
fn json_edited_by_hand_falls_back_to_empty_values() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "a", 0)], vec![]),
    )
    .unwrap();
    conn.execute(
        "UPDATE accounts SET sources = 'not json', extras = '{\"podcasts\":'",
        [],
    )
    .unwrap();
    let (header, ts, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["sources"], serde_json::json!([]));
    assert_eq!(header["extras"], serde_json::json!({}));
    assert_eq!(ts.len(), 1);
}

#[test]
fn plays_of_songs_that_are_gone_are_left_out() {
    let mut conn = in_memory();
    apply(
        &mut conn,
        "me",
        &change(true, vec![play(T0, "a", 0)], vec![]),
    )
    .unwrap();
    // As a database browser can leave it.
    conn.execute_batch(
        "PRAGMA foreign_keys = OFF;
         INSERT INTO plays (owner, ended_at, ms_played, song_id) VALUES ('me', 1700000000001, 5, 999);",
    )
    .unwrap();
    let (header, ts, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(ts, vec![T0 as f64]);
    assert_eq!(header["n"], 1);
}

#[test]
fn the_latest_artwork_and_length_in_a_save_win() {
    let mut conn = in_memory();
    let mut plays: Vec<Play> = (0..4).map(|i| play(T0 + i, "a", 0)).collect();
    plays[0].image = Some("https://i.scdn.co/image/old".into());
    plays[1].duration_ms = Some(200_000.0);
    plays[2].image = Some("https://i.scdn.co/image/new".into());
    // Unknown again, or impossible: what is known is kept.
    plays[3].duration_ms = Some(1e300);
    apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/new");
    assert_eq!(header["tracks"][0][5], 200_000);
}

/// A deterministic random number generator (xorshift).
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

/// A play as `load` gives it back: (ended_at, ms_played, name, artist, album, uri, flags, platform,
/// country).
type LoadedPlay = (
    i64,
    u32,
    String,
    String,
    String,
    Option<String>,
    u8,
    Option<String>,
    Option<String>,
);

fn as_loaded(play: &Play) -> LoadedPlay {
    let (uri, name, artist, album) = play.song();
    (
        play.ended_at(),
        play.ms_played() as u32,
        name.into(),
        artist.into(),
        album.into(),
        (!uri.is_empty()).then(|| uri.into()),
        play.flags,
        play.platform().map(Into::into),
        play.country().map(Into::into),
    )
}

fn loaded(conn: &Connection) -> Vec<LoadedPlay> {
    let (header, ts, ms, tr, flags, platform, country) = decode(&load(conn, "me").unwrap());
    let text = |v: &serde_json::Value| v.as_str().map(String::from);
    let name = |table: &str, i: u8| text(&header[table][i as usize]);
    (0..ts.len())
        .map(|i| {
            let track = &header["tracks"][tr[i] as usize];
            (
                ts[i] as i64,
                ms[i],
                text(&track[0]).unwrap(),
                text(&header["artists"][track[1].as_u64().unwrap() as usize]).unwrap(),
                text(&header["albums"][track[2].as_u64().unwrap() as usize]).unwrap(),
                text(&track[3]),
                flags[i],
                name("platforms", platform[i]),
                name("countries", country[i]),
            )
        })
        .collect()
}

/// Random saves (rewrites, inserts and deletes; long, multi-byte and empty names; repeated plays)
/// checked against a plain list of what should be stored.
#[test]
fn random_saves_load_back_exactly() {
    let mut random = Random(0x5EED_CAFE_F00D);
    let names = [
        "a",
        "Ünïcödé",
        "🎵 emoji 🎶",
        "",
        &"é".repeat(200),
        &"x".repeat(299),
        "same",
    ];
    let make = |random: &mut Random| {
        let pick = |random: &mut Random, list: &[&str]| {
            list[random.below(list.len() as u64) as usize].to_string()
        };
        let uri = match random.below(3) {
            0 => None,
            1 => Some(String::new()),
            _ => Some(format!("spotify:track:{}", random.below(5))),
        };
        let platform = ["windows", "", "ios"][random.below(3) as usize];
        Play {
            ended_at: (T0 + random.below(50) as i64 * 1000) as f64,
            ms_played: random.below(400_000) as f64,
            name: pick(random, &names),
            artist: pick(random, &names[..3]),
            album: pick(random, &names[3..]),
            uri,
            flags: random.below(64) as u8,
            platform: (random.below(4) > 0).then(|| platform.to_string()),
            country: (random.below(2) == 0).then(|| "SE".to_string()),
            image: (random.below(2) == 0)
                .then(|| format!("https://i.scdn.co/image/{}", random.below(3))),
            duration_ms: (random.below(2) == 0).then(|| 1000.0 + random.below(3) as f64),
        }
    };
    let mut conn = in_memory();
    let mut model: Vec<LoadedPlay> = Vec::new();
    for round in 0..40 {
        if round == 0 || random.below(10) == 0 {
            let plays: Vec<Play> = (0..random.below(120)).map(|_| make(&mut random)).collect();
            model = plays.iter().map(as_loaded).collect();
            if random.below(4) > 0 {
                rewrite(&mut conn, "me", &plays, 25, &format!("round {round}")).unwrap();
            } else {
                // As older versions of the UI send it: a first chunk replacing, the rest added.
                let mut chunks = plays.chunks(25).peekable();
                if chunks.peek().is_none() {
                    apply(&mut conn, "me", &change(true, vec![], vec![])).unwrap();
                }
                let mut first = true;
                for chunk in chunks {
                    apply(&mut conn, "me", &change(first, chunk.to_vec(), vec![])).unwrap();
                    first = false;
                }
            }
        } else {
            let insert: Vec<Play> = (0..random.below(20)).map(|_| make(&mut random)).collect();
            // Some of the deleted plays were never stored.
            let mut delete = Vec::new();
            for _ in 0..random.below(15) {
                if !model.is_empty() && random.below(4) > 0 {
                    let stored = model.swap_remove(random.below(model.len() as u64) as usize);
                    let (ended_at, ms_played, name, artist, album, uri, flags, platform, country) =
                        stored;
                    delete.push(Play {
                        ended_at: ended_at as f64,
                        ms_played: ms_played as f64,
                        name,
                        artist,
                        album,
                        uri,
                        flags,
                        platform,
                        country,
                        image: None,
                        duration_ms: None,
                    });
                } else {
                    let mut gone = make(&mut random);
                    gone.ended_at = (T0 - 1) as f64;
                    delete.push(gone);
                }
            }
            model.extend(insert.iter().map(as_loaded));
            let stored = apply(&mut conn, "me", &change(false, insert, delete)).unwrap();
            assert_eq!(stored, model.len() as u64, "round {round}");
        }
        let mut expected = model.clone();
        expected.sort();
        let got = loaded(&conn);
        assert!(got.windows(2).all(|w| w[0].0 <= w[1].0), "sorted by time");
        let mut got_sorted = got.clone();
        got_sorted.sort();
        assert_eq!(got_sorted, expected, "round {round}");
        // No song is stored that no play refers to.
        assert_eq!(
            counts(&conn).unwrap().1 as usize,
            got.iter()
                .map(|s| (&s.5, &s.2, &s.3, &s.4))
                .collect::<std::collections::HashSet<_>>()
                .len(),
            "round {round}"
        );
    }
}

#[test]
fn loads_back_a_large_history() {
    let mut conn = in_memory();
    let plays: Vec<Play> = (0..200_000)
        .map(|i| play(T0 + i * 60_000, &format!("song{}", i % 5_000), 0))
        .collect();
    apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
    let (header, ts, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(ts.len(), 200_000);
    assert_eq!(header["tracks"].as_array().unwrap().len(), 5_000);
}

/// A full rewrite as `sqliteSave` sends it: every part but the last staged.
fn rewrite(
    conn: &mut Connection,
    owner: &str,
    plays: &[Play],
    size: usize,
    id: &str,
) -> Result<u64, Failure> {
    let parts: Vec<&[Play]> = plays.chunks(size).collect();
    let Some((last, staged)) = parts.split_last() else {
        return apply(conn, owner, &change(true, vec![], vec![]));
    };
    if staged.is_empty() {
        return apply(conn, owner, &change(true, last.to_vec(), vec![]));
    }
    for (k, plays) in staged.iter().enumerate() {
        stage(conn, owner, &part(id, k == 0, plays.to_vec()))?;
    }
    let staged_plays = (plays.len() - last.len()) as u64;
    apply(conn, owner, &finish(id, staged_plays, last.to_vec()))
}

fn part(id: &str, first: bool, insert: Vec<Play>) -> StagePart {
    StagePart {
        id: id.into(),
        first,
        insert,
    }
}

fn finish(id: &str, plays: u64, insert: Vec<Play>) -> Change {
    Change {
        staged: Some(Staged {
            id: id.into(),
            plays,
        }),
        ..change(true, insert, vec![])
    }
}

fn many(from: i64, n: i64, prefix: &str) -> Vec<Play> {
    (0..n)
        .map(|i| play(T0 + from + i, &format!("{prefix} {}", i % 7), 0))
        .collect()
}

#[test]
fn a_rewrite_in_parts_lands_whole_or_not_at_all() {
    let dir = TempDir::new("staged");
    let path = dir.join(FILE_NAME);
    let mut conn = open(&path).unwrap();
    apply(&mut conn, "me", &change(true, many(0, 10, "old"), vec![])).unwrap();
    let before = loaded(&conn);

    assert_eq!(
        stage(&mut conn, "me", &part("r1", true, many(100, 30, "new"))).unwrap(),
        30
    );
    assert_eq!(
        stage(&mut conn, "me", &part("r1", false, many(200, 30, "new"))).unwrap(),
        60
    );
    assert_eq!(
        loaded(&conn),
        before,
        "staged plays aren't in the history yet"
    );
    // The app is killed here: the parts are gone with the connection.
    drop(conn);
    let mut conn = open(&path).unwrap();
    assert_eq!(loaded(&conn), before);
    let refused = apply(&mut conn, "me", &finish("r1", 60, many(300, 5, "new")));
    assert_eq!(refused.unwrap_err().to_string(), INTERRUPTED);
    assert_eq!(
        loaded(&conn),
        before,
        "nothing of a refused finish is written"
    );

    let plays = [
        many(100, 30, "new"),
        many(200, 30, "new"),
        many(300, 5, "new"),
    ]
    .concat();
    assert_eq!(rewrite(&mut conn, "me", &plays, 30, "r2").unwrap(), 65);
    let mut expected: Vec<LoadedPlay> = plays.iter().map(as_loaded).collect();
    expected.sort();
    assert_eq!(loaded(&conn), expected);
    assert_eq!(counts(&conn).unwrap(), (65, 7), "the old songs are dropped");
    let staged: i64 = conn
        .query_row("SELECT COUNT(*) FROM temp.sqlite_master", [], |r| r.get(0))
        .unwrap();
    assert_eq!(staged, 0);
}

#[test]
fn a_rewrite_whose_parts_went_astray_is_refused() {
    let mut conn = in_memory();
    apply(&mut conn, "me", &change(true, many(0, 3, "old"), vec![])).unwrap();
    let before = loaded(&conn);
    // The first part went to an earlier connection.
    let err = stage(&mut conn, "me", &part("r1", false, many(10, 2, "x"))).unwrap_err();
    assert_eq!(err.to_string(), INTERRUPTED);
    stage(&mut conn, "me", &part("r1", true, many(10, 2, "x"))).unwrap();
    assert!(stage(&mut conn, "you", &part("r1", false, many(20, 2, "x"))).is_err());
    assert!(stage(&mut conn, "me", &part("r0", false, many(20, 2, "x"))).is_err());
    for (owner, c) in [
        ("me", finish("r1", 3, vec![])),
        ("me", finish("r9", 2, vec![])),
        ("you", finish("r1", 2, vec![])),
    ] {
        assert_eq!(
            apply(&mut conn, owner, &c).unwrap_err().to_string(),
            INTERRUPTED
        );
        assert_eq!(loaded(&conn), before);
        // A refused finish drops what was staged.
        stage(&mut conn, "me", &part("r1", true, many(10, 2, "x"))).unwrap();
    }
    // A new first part drops what an unfinished rewrite staged.
    stage(&mut conn, "me", &part("r2", true, many(30, 4, "y"))).unwrap();
    assert_eq!(apply(&mut conn, "me", &finish("r2", 4, vec![])).unwrap(), 4);
    assert_eq!(loaded(&conn).len(), 4);
    let mut not_replacing = finish("r3", 0, vec![]);
    not_replacing.replace = false;
    assert!(apply(&mut conn, "me", &not_replacing).is_err());
}

#[test]
fn staged_plays_are_checked_like_saved_ones() {
    let mut conn = in_memory();
    let mut bad = play(T0, "b", 0);
    bad.ended_at = f64::NAN;
    assert!(stage(
        &mut conn,
        "me",
        &part("r", true, vec![play(T0, "a", 0), bad])
    )
    .is_err());
    assert!(stage(&mut conn, "", &part("r", true, vec![])).is_err());
    assert!(stage(&mut conn, "me", &part("", true, vec![])).is_err());
    assert!(stage(&mut conn, "me", &part(&"x".repeat(65), true, vec![])).is_err());
    assert!(stage(&mut conn, "me", &part("a\nb", true, vec![])).is_err());
    let mut long = play(T0, "x", 0);
    long.name = "é".repeat(400);
    stage(&mut conn, "me", &part("r", true, vec![long])).unwrap();
    apply(&mut conn, "me", &finish("r", 1, vec![])).unwrap();
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["tracks"][0][0].as_str().unwrap().len(), 300);
}

#[test]
fn a_rewrite_in_parts_keeps_the_latest_artwork_and_length() {
    let mut conn = in_memory();
    let mut plays: Vec<Play> = (0..6).map(|i| play(T0 + i, "a", 0)).collect();
    plays[0].image = Some("https://i.scdn.co/image/old".into());
    plays[1].duration_ms = Some(200_000.0);
    plays[3].image = Some("https://i.scdn.co/image/new".into());
    plays[5].duration_ms = Some(1e300);
    rewrite(&mut conn, "me", &plays, 2, "r").unwrap();
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/new");
    assert_eq!(header["tracks"][0][5], 200_000);
    // A song the history already has keeps what a rewrite doesn't know.
    let plain: Vec<Play> = (0..4).map(|i| play(T0 + i, "a", 0)).collect();
    rewrite(&mut conn, "me", &plain, 2, "r2").unwrap();
    let (header, ..) = decode(&load(&conn, "me").unwrap());
    assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/new");
}

#[test]
fn staging_takes_no_lock_on_the_history_file() {
    let dir = TempDir::new("staged-lock");
    let path = dir.join(FILE_NAME);
    let mut conn = open(&path).unwrap();
    apply(&mut conn, "me", &change(true, many(0, 3, "old"), vec![])).unwrap();
    let other = Connection::open(&path).unwrap();
    other.execute_batch("BEGIN IMMEDIATE;").unwrap();
    conn.busy_timeout(Duration::from_millis(50)).unwrap();
    stage(&mut conn, "me", &part("r", true, many(10, 5, "new"))).unwrap();
    stage(&mut conn, "me", &part("r", false, many(20, 5, "new"))).unwrap();
    // Finishing needs the history file.
    let err = apply(&mut conn, "me", &finish("r", 10, vec![])).unwrap_err();
    assert!(
        err.to_string()
            .starts_with("The history database is in use"),
        "{err}"
    );
    assert!(
        !err.needs_reopen(),
        "another program's lock keeps the connection"
    );
    other.execute_batch("COMMIT;").unwrap();
    assert_eq!(loaded(&conn).len(), 3);
    let plays = [many(10, 5, "new"), many(20, 5, "new")].concat();
    assert_eq!(rewrite(&mut conn, "me", &plays, 5, "r2").unwrap(), 10);
}

fn expecting(insert: Vec<Play>, plays: u64, updated_at: f64) -> Change {
    Change {
        expect: Some(Expect { plays, updated_at }),
        ..change(false, insert, vec![])
    }
}

#[test]
fn a_difference_applies_only_to_the_history_it_was_computed_from() {
    let mut conn = in_memory();
    let updated = meta().updated_at;
    // No history at all.
    let err = apply(
        &mut conn,
        "me",
        &expecting(vec![play(T0, "a", 0)], 0, updated),
    );
    assert_eq!(err.unwrap_err().to_string(), CHANGED);
    assert!(load(&conn, "me").unwrap().is_empty());
    apply(&mut conn, "me", &change(true, many(0, 3, "a"), vec![])).unwrap();
    for (plays, at) in [(2, updated), (4, updated), (3, updated + 1.0)] {
        let err = apply(
            &mut conn,
            "me",
            &expecting(vec![play(T0 + 50, "b", 0)], plays, at),
        );
        assert_eq!(
            err.unwrap_err().to_string(),
            CHANGED,
            "{plays} plays at {at}"
        );
        assert_eq!(loaded(&conn).len(), 3, "nothing written");
    }
    assert_eq!(
        apply(
            &mut conn,
            "me",
            &expecting(vec![play(T0 + 50, "b", 0)], 3, updated)
        )
        .unwrap(),
        4
    );
    // Without a stored time, the count decides.
    conn.execute("UPDATE accounts SET updated_at = 0", [])
        .unwrap();
    assert_eq!(
        apply(
            &mut conn,
            "me",
            &expecting(vec![play(T0 + 60, "c", 0)], 4, 12345.0)
        )
        .unwrap(),
        5
    );
}
