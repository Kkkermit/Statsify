//! The listening history: every play, imported or recorded, in a SQLite database in the app's data
//! folder. The schema and the binary format `history_load` answers with are documented in
//! `docs/DATABASE.md`.
//!
//! The UI loads a whole history in one binary response and saves only the plays that changed. The
//! commands run on a blocking worker thread: a first import, or the VACUUM after erasing, would
//! freeze the window for seconds on the main one.

mod database;
#[cfg(test)]
mod tests;

use std::collections::HashMap;

use rusqlite::{
    params, Connection, OptionalExtension, Statement, Transaction, TransactionBehavior,
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

pub(crate) use database::Failure;
pub use database::{HistoryDb, FILE_NAME};

/// Largest `extras` JSON accepted, in bytes.
const MAX_EXTRAS: usize = 16 * 1024 * 1024;
const MAX_SOURCES: usize = 100_000;
/// Platform/country indexes are bytes in the UI; 255 means "unknown".
const UNKNOWN: u8 = 255;
/// Longest name, URI or URL kept, in bytes.
const MAX_TEXT: usize = 300;
const MAX_OWNER: usize = 128;
const MAX_ROWS: usize = 5_000_000;
/// Plays must fall between 2006 and a little past now, as clocks can differ (the importer's rule).
const MIN_TS: i64 = 1_136_073_600_000;
const MAX_AHEAD_MS: i64 = 2 * 86_400_000;
const MAGIC: &[u8; 4] = b"SSH1";
/// Bytes per play in `load`'s columns: f64 + u32 + u32 + three u8.
const BYTES_PER_PLAY: usize = 19;
/// Longest id the UI may give a staged rewrite.
const MAX_STAGE_ID: usize = 64;
/// What an incremental save answers when the database doesn't hold the history the UI computed it
/// from. The UI then loads it again and redoes its change on top.
pub const CHANGED: &str = "history_changed";
/// What a staged rewrite is answered with when its parts aren't all there. The UI starts it again
/// from the first part.
pub const INTERRUPTED: &str =
    "The save was interrupted before all of it arrived. It starts again with the next save.";
/// Where a rewrite too big for one message waits for its last part (`history_stage`): the
/// connection's private TEMP database, so a crash between parts leaves the history untouched.
const CREATE_STAGING: &str = r#"
CREATE TEMP TABLE IF NOT EXISTS staging (owner TEXT NOT NULL, id TEXT NOT NULL, plays INTEGER NOT NULL);
CREATE TEMP TABLE IF NOT EXISTS staged_songs (
    id INTEGER PRIMARY KEY, uri TEXT NOT NULL, name TEXT NOT NULL, artist TEXT NOT NULL,
    album TEXT NOT NULL, image TEXT, duration_ms INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS temp.staged_songs_identity ON staged_songs (uri, name, artist, album);
CREATE TEMP TABLE IF NOT EXISTS staged_plays (
    id INTEGER PRIMARY KEY, ended_at INTEGER NOT NULL, ms_played INTEGER NOT NULL,
    song INTEGER NOT NULL, flags INTEGER NOT NULL, platform TEXT, country TEXT
);
"#;
const DROP_STAGING: &str = "DROP TABLE IF EXISTS temp.staged_plays; DROP TABLE IF EXISTS temp.staged_songs; DROP TABLE IF EXISTS temp.staging;";

/// One play, which the UI sends as an array of these fields in this order (`PlayRow` in
/// `app/history/diff.ts`).
#[derive(Debug, Clone, Deserialize)]
struct Play {
    ended_at: f64,
    ms_played: f64,
    name: String,
    artist: String,
    album: String,
    uri: Option<String>,
    flags: u8,
    platform: Option<String>,
    country: Option<String>,
    #[serde(default)]
    image: Option<String>,
    #[serde(default)]
    duration_ms: Option<f64>,
}

/// A song's identity, as the `songs_identity` index has it: (uri, name, artist, album).
type SongKey<'a> = (&'a str, &'a str, &'a str, &'a str);

/// `s` cut to MAX_TEXT bytes, between characters.
fn clip(s: &str) -> &str {
    if s.len() <= MAX_TEXT {
        return s;
    }
    let mut end = MAX_TEXT;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// Optional text, clipped; empty counts as missing.
fn clip_opt(s: &Option<String>) -> Option<&str> {
    s.as_deref().filter(|v| !v.is_empty()).map(clip)
}

impl Play {
    fn ended_at(&self) -> i64 {
        self.ended_at as i64
    }

    fn ms_played(&self) -> i64 {
        self.ms_played as i64
    }

    fn song(&self) -> SongKey<'_> {
        (
            clip_opt(&self.uri).unwrap_or(""),
            clip(&self.name),
            clip(&self.artist),
            clip(&self.album),
        )
    }

    fn platform(&self) -> Option<&str> {
        clip_opt(&self.platform)
    }

    fn country(&self) -> Option<&str> {
        clip_opt(&self.country)
    }

    fn image(&self) -> Option<&str> {
        clip_opt(&self.image)
    }

    /// The song's length, when it is a plausible one.
    fn duration(&self) -> Option<i64> {
        self.duration_ms
            .filter(|d| d.is_finite() && *d > 0.0 && *d <= u32::MAX as f64)
            .map(|d| d as i64)
    }

    fn check(&self, latest: f64) -> Result<(), String> {
        if !self.ended_at.is_finite() || self.ended_at < MIN_TS as f64 || self.ended_at > latest {
            return Err("A play has an impossible date.".into());
        }
        if !self.ms_played.is_finite() || self.ms_played < 0.0 || self.ms_played > u32::MAX as f64 {
            return Err("A play has an impossible length.".into());
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    sources: serde_json::Value,
    podcast_ms: f64,
    podcast_plays: f64,
    updated_at: f64,
    /// Everything else kept per account (`{ "podcasts": ... }`); what is stored stays when it is
    /// left out.
    #[serde(default)]
    extras: Option<serde_json::Value>,
}

/// The parts of a full rewrite sent ahead with `history_stage`, which a save finishes.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Staged {
    id: String,
    /// How many plays the UI staged, all of which must have arrived.
    plays: u64,
}

/// The history an incremental save was computed from.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Expect {
    plays: u64,
    updated_at: f64,
}

/// One save from the UI (`history_apply`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// Replace all of this account's plays.
    replace: bool,
    insert: Vec<Play>,
    delete: Vec<Play>,
    meta: Meta,
    /// With `replace`: the plays staged before these, which go in first.
    #[serde(default)]
    staged: Option<Staged>,
    /// Without `replace`: what the account must hold for the change to apply.
    #[serde(default)]
    expect: Option<Expect>,
}

/// One part of a full rewrite (`history_stage`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagePart {
    /// Chosen by the UI for one rewrite.
    id: String,
    /// The rewrite's first part, which drops whatever an unfinished one staged.
    first: bool,
    insert: Vec<Play>,
}

/// What `history_info` answers.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    path: String,
    bytes: u64,
    plays: u64,
    songs: u64,
}

pub(crate) fn check_owner(owner: &str) -> Result<(), String> {
    if owner.is_empty() || owner.len() > MAX_OWNER || owner.chars().any(char::is_control) {
        return Err("Invalid account id.".into());
    }
    Ok(())
}

/// Refuse more plays than one save may hold, and any with an impossible date or length.
fn check_plays(count: usize, inserted: &[Play]) -> Result<(), Failure> {
    if count > MAX_ROWS {
        return Err("Too many plays in one save.".into());
    }
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64);
    let latest = (now_ms + MAX_AHEAD_MS) as f64;
    for play in inserted {
        play.check(latest)?;
    }
    Ok(())
}

/// A song a save has looked up or written, and the artwork and length it last wrote to it.
struct KnownSong<'a> {
    id: i64,
    image: Option<&'a str>,
    duration: Option<i64>,
}

/// Song ids for one save, remembered because most of its plays are of songs it has met already.
struct Songs<'c, 'a> {
    find: Statement<'c>,
    insert: Statement<'c>,
    fill_in: Statement<'c>,
    known: HashMap<SongKey<'a>, KnownSong<'a>>,
}

impl<'c, 'a> Songs<'c, 'a> {
    fn stored(tx: &'c Transaction) -> rusqlite::Result<Self> {
        Self::in_table(tx, "main.songs")
    }

    fn staged(tx: &'c Transaction) -> rusqlite::Result<Self> {
        Self::in_table(tx, "temp.staged_songs")
    }

    fn in_table(tx: &'c Transaction, table: &'static str) -> rusqlite::Result<Self> {
        Ok(Self {
            find: tx.prepare(&format!(
                "SELECT id FROM {table} WHERE uri = ?1 AND name = ?2 AND artist = ?3 AND album = ?4"
            ))?,
            insert: tx.prepare(&format!(
                "INSERT INTO {table} AS s (uri, name, artist, album, image, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (uri, name, artist, album) DO UPDATE SET
                   image = COALESCE(excluded.image, s.image),
                   duration_ms = COALESCE(excluded.duration_ms, s.duration_ms)
                 RETURNING id"
            ))?,
            fill_in: tx.prepare(&format!(
                "UPDATE {table} SET image = COALESCE(?2, image), duration_ms = COALESCE(?3, duration_ms) WHERE id = ?1"
            ))?,
            known: HashMap::new(),
        })
    }

    /// The id of the song `play` is of, if it is stored.
    fn find(&mut self, play: &'a Play) -> rusqlite::Result<Option<i64>> {
        let key = play.song();
        if let Some(song) = self.known.get(&key) {
            return Ok(Some(song.id));
        }
        let (uri, name, artist, album) = key;
        let id = self
            .find
            .query_row(params![uri, name, artist, album], |r| r.get(0))
            .optional()?;
        if let Some(id) = id {
            let song = KnownSong {
                id,
                image: None,
                duration: None,
            };
            self.known.insert(key, song);
        }
        Ok(id)
    }

    /// The id of the song `play` is of, storing the song or filling in its artwork and length.
    fn upsert(&mut self, play: &'a Play) -> rusqlite::Result<i64> {
        let key = play.song();
        let (image, duration) = (play.image(), play.duration());
        if let Some(song) = self.known.get_mut(&key) {
            // Plays of one song usually carry the same artwork and length: write only what is new.
            let new_image = image.is_some() && image != song.image;
            let new_duration = duration.is_some() && duration != song.duration;
            if new_image || new_duration {
                self.fill_in.execute(params![song.id, image, duration])?;
                song.image = image.or(song.image);
                song.duration = duration.or(song.duration);
            }
            return Ok(song.id);
        }
        let (uri, name, artist, album) = key;
        let id = self
            .insert
            .query_row(params![uri, name, artist, album, image, duration], |r| {
                r.get(0)
            })?;
        let song = KnownSong {
            id,
            image,
            duration,
        };
        self.known.insert(key, song);
        Ok(id)
    }
}

/// Whether the account holds the history the UI computed its change from. It doesn't when the file
/// was replaced or edited since, or a save the UI thinks failed went through.
fn holds_expected(tx: &Transaction, owner: &str, expect: &Expect) -> rusqlite::Result<bool> {
    let stored: Option<(i64, i64)> = tx
        .query_row(
            "SELECT updated_at, (SELECT COUNT(*) FROM plays WHERE owner = ?1) FROM accounts WHERE owner = ?1",
            [owner],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    // Without a time (a file edited by hand) the UI uses its own clock, which can't be compared.
    Ok(stored.is_some_and(|(updated_at, plays)| {
        plays as u64 == expect.plays && (updated_at <= 0 || updated_at == expect.updated_at as i64)
    }))
}

/// Move a staged rewrite into the history: the songs first, then the plays, matched to them by
/// identity.
fn move_staged_in(tx: &Transaction, owner: &str, staged: &Staged) -> Result<(), Failure> {
    let has_staging: bool = tx.query_row(
        "SELECT COUNT(*) FROM temp.sqlite_master WHERE name = 'staging'",
        [],
        |r| r.get::<_, i64>(0).map(|n| n > 0),
    )?;
    let current: Option<(String, String, i64)> = if has_staging {
        tx.query_row("SELECT owner, id, plays FROM temp.staging", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?
    } else {
        None
    };
    // Parts can be lost: the connection was opened again, or another rewrite started since.
    let whole = current.is_some_and(|(o, id, plays)| {
        o == owner && id == staged.id && plays as u64 == staged.plays
    });
    if !whole {
        return Err(INTERRUPTED.into());
    }
    tx.execute(
        "INSERT INTO main.songs AS s (uri, name, artist, album, image, duration_ms)
         SELECT uri, name, artist, album, image, duration_ms FROM temp.staged_songs WHERE true
         ON CONFLICT (uri, name, artist, album) DO UPDATE SET
           image = COALESCE(excluded.image, s.image),
           duration_ms = COALESCE(excluded.duration_ms, s.duration_ms)",
        [],
    )?;
    let moved = tx.execute(
        "INSERT INTO main.plays (owner, ended_at, ms_played, song_id, flags, platform, country)
         SELECT ?1, p.ended_at, p.ms_played, s.id, p.flags, p.platform, p.country
         FROM temp.staged_plays p
         JOIN temp.staged_songs t ON t.id = p.song
         JOIN main.songs s ON s.uri = t.uri AND s.name = t.name AND s.artist = t.artist AND s.album = t.album
         ORDER BY p.id",
        [owner],
    )?;
    if moved as u64 != staged.plays {
        return Err(INTERRUPTED.into());
    }
    Ok(())
}

/// Write a checked change; returns the account's play count.
fn write(
    tx: &Transaction,
    owner: &str,
    change: &Change,
    sources: &str,
    extras: Option<&str>,
) -> Result<u64, Failure> {
    if let Some(expect) = &change.expect {
        if !holds_expected(tx, owner, expect)? {
            return Err(CHANGED.into());
        }
    }
    let meta = &change.meta;
    tx.execute(
        "INSERT INTO accounts (owner, sources, podcast_ms, podcast_plays, updated_at, extras) VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, '{}'))
         ON CONFLICT (owner) DO UPDATE SET sources = excluded.sources, podcast_ms = excluded.podcast_ms,
           podcast_plays = excluded.podcast_plays, updated_at = excluded.updated_at,
           extras = COALESCE(?6, accounts.extras)",
        params![
            owner,
            sources,
            meta.podcast_ms.max(0.0) as i64,
            meta.podcast_plays.max(0.0) as i64,
            meta.updated_at as i64,
            extras
        ],
    )?;
    if change.replace {
        tx.execute("DELETE FROM plays WHERE owner = ?1", [owner])?;
        if let Some(staged) = &change.staged {
            move_staged_in(tx, owner, staged)?;
        }
    }
    let mut songs = Songs::stored(tx)?;
    if !change.replace && !change.delete.is_empty() {
        // LIMIT 1: an account can hold several identical plays.
        let mut delete = tx.prepare(
            "DELETE FROM plays WHERE id = (SELECT id FROM plays WHERE owner = ?1 AND ended_at = ?2
             AND ms_played = ?3 AND song_id = ?4 AND flags = ?5 AND platform IS ?6 AND country IS ?7 LIMIT 1)",
        )?;
        for play in &change.delete {
            if let Some(song) = songs.find(play)? {
                delete.execute(params![
                    owner,
                    play.ended_at(),
                    play.ms_played(),
                    song,
                    play.flags,
                    play.platform(),
                    play.country()
                ])?;
            }
        }
    }
    let mut insert = tx.prepare(
        "INSERT INTO plays (owner, ended_at, ms_played, song_id, flags, platform, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for play in &change.insert {
        let song = songs.upsert(play)?;
        insert.execute(params![
            owner,
            play.ended_at(),
            play.ms_played(),
            song,
            play.flags,
            play.platform(),
            play.country()
        ])?;
    }
    if change.replace || !change.delete.is_empty() {
        drop_unused_songs(tx)?;
    }
    let plays: i64 = tx.query_row(
        "SELECT COUNT(*) FROM plays WHERE owner = ?1",
        [owner],
        |r| r.get(0),
    )?;
    Ok(plays as u64)
}

fn check_stage_id(id: &str) -> Result<(), Failure> {
    if id.is_empty() || id.len() > MAX_STAGE_ID || id.chars().any(char::is_control) {
        return Err("Invalid save id.".into());
    }
    Ok(())
}

fn apply(conn: &mut Connection, owner: &str, change: &Change) -> Result<u64, Failure> {
    let result = apply_change(conn, owner, change);
    if change.staged.is_some() {
        // Failing here is harmless: the next rewrite's first part drops the staged plays too.
        let _ = conn.execute_batch(DROP_STAGING);
    }
    result
}

fn apply_change(conn: &mut Connection, owner: &str, change: &Change) -> Result<u64, Failure> {
    check_owner(owner)?;
    check_plays(change.insert.len() + change.delete.len(), &change.insert)?;
    if let Some(staged) = &change.staged {
        check_stage_id(&staged.id)?;
        if !change.replace {
            return Err("Only a full rewrite can finish staged plays.".into());
        }
    }
    let sources = serde_json::to_string(&change.meta.sources).map_err(|e| e.to_string())?;
    if sources.len() > MAX_SOURCES {
        return Err("Source list is too large.".into());
    }
    let extras = match &change.meta.extras {
        Some(v) if v.is_object() => Some(serde_json::to_string(v).map_err(|e| e.to_string())?),
        Some(serde_json::Value::Null) | None => None,
        Some(_) => return Err("Extras must be an object.".into()),
    };
    if extras.as_ref().is_some_and(|e| e.len() > MAX_EXTRAS) {
        return Err("Podcast history is too large.".into());
    }
    // Immediate: take the write lock now, waiting for another program to finish writing.
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let plays = write(&tx, owner, change, &sources, extras.as_deref())?;
    tx.commit()?;
    Ok(plays)
}

/// Hold back part of a full rewrite until `apply` finishes it; returns how many plays are staged.
fn stage(conn: &mut Connection, owner: &str, part: &StagePart) -> Result<u64, Failure> {
    check_owner(owner)?;
    check_stage_id(&part.id)?;
    check_plays(part.insert.len(), &part.insert)?;
    if part.first {
        conn.execute_batch(DROP_STAGING)?;
    }
    let tx = conn.transaction()?;
    tx.execute_batch(CREATE_STAGING)?;
    let current: Option<(String, String, i64)> = tx
        .query_row("SELECT owner, id, plays FROM temp.staging", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?;
    let before = match current {
        None if part.first => {
            tx.execute(
                "INSERT INTO temp.staging (owner, id, plays) VALUES (?1, ?2, 0)",
                params![owner, part.id],
            )?;
            0
        }
        Some((o, id, plays)) if !part.first && o == owner && id == part.id => plays as u64,
        _ => return Err(INTERRUPTED.into()),
    };
    let plays = before + part.insert.len() as u64;
    if plays > MAX_ROWS as u64 {
        return Err("Too many plays in one save.".into());
    }
    {
        let mut songs = Songs::staged(&tx)?;
        let mut insert = tx.prepare(
            "INSERT INTO temp.staged_plays (ended_at, ms_played, song, flags, platform, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for play in &part.insert {
            let song = songs.upsert(play)?;
            insert.execute(params![
                play.ended_at(),
                play.ms_played(),
                song,
                play.flags,
                play.platform(),
                play.country()
            ])?;
        }
    }
    tx.execute("UPDATE temp.staging SET plays = ?1", [plays as i64])?;
    tx.commit()?;
    Ok(plays)
}

/// Names and their indexes in a `load` header, in order of first use.
#[derive(Default)]
struct NameTable {
    names: Vec<String>,
    index: HashMap<String, u32>,
}

impl NameTable {
    fn intern(&mut self, name: &str) -> u32 {
        if let Some(&i) = self.index.get(name) {
            return i;
        }
        let i = self.names.len() as u32;
        self.index.insert(name.to_owned(), i);
        self.names.push(name.to_owned());
        i
    }

    /// For the tables the UI indexes with a byte: UNKNOWN for no name, or no room for another.
    fn intern_byte(&mut self, name: Option<&str>) -> u8 {
        match name {
            Some(name) if self.names.len() < UNKNOWN as usize || self.index.contains_key(name) => {
                self.intern(name) as u8
            }
            _ => UNKNOWN,
        }
    }
}

/// A song in a `load` header: [name, artist index, album index, uri, image, duration].
#[derive(Serialize)]
struct Track(
    String,
    u32,
    u32,
    Option<String>,
    Option<String>,
    Option<i64>,
);

/// The JSON header of `load`'s answer.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Header<'a> {
    n: usize,
    tracks: &'a [Track],
    artists: &'a [String],
    albums: &'a [String],
    platforms: &'a [String],
    countries: &'a [String],
    sources: &'a RawValue,
    podcast_ms: i64,
    podcast_plays: i64,
    updated_at: i64,
    extras: &'a RawValue,
}

/// JSON stored in the database, passed on as it is; `fallback` if it isn't valid (a file edited by
/// hand).
fn stored_json<'a>(text: &'a str, fallback: &'static str) -> &'a RawValue {
    serde_json::from_str(text)
        .or_else(|_| serde_json::from_str(fallback))
        .expect("the fallback is valid JSON")
}

struct Account {
    sources: String,
    podcast_ms: i64,
    podcast_plays: i64,
    updated_at: i64,
    extras: String,
}

/// An account's plays as columns, and the tables they index into.
#[derive(Default)]
struct Columns {
    ts: Vec<f64>,
    ms: Vec<u32>,
    track: Vec<u32>,
    flags: Vec<u8>,
    platform: Vec<u8>,
    country: Vec<u8>,
    tracks: Vec<Track>,
    artists: NameTable,
    albums: NameTable,
    platforms: NameTable,
    countries: NameTable,
}

fn text<'r>(row: &'r rusqlite::Row, i: usize) -> rusqlite::Result<&'r str> {
    Ok(row.get_ref(i)?.as_str()?)
}

fn text_or_null<'r>(row: &'r rusqlite::Row, i: usize) -> rusqlite::Result<Option<&'r str>> {
    Ok(row.get_ref(i)?.as_str_or_null()?)
}

/// An account's plays, oldest first.
fn read_plays(conn: &Connection, owner: &str) -> rusqlite::Result<Columns> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM plays WHERE owner = ?1",
        [owner],
        |r| r.get(0),
    )?;
    let n = n as usize;
    let mut c = Columns {
        ts: Vec::with_capacity(n),
        ms: Vec::with_capacity(n),
        track: Vec::with_capacity(n),
        flags: Vec::with_capacity(n),
        platform: Vec::with_capacity(n),
        country: Vec::with_capacity(n),
        ..Columns::default()
    };
    // Each song is read once, which is faster than joining it to every play.
    let mut track_of_song: HashMap<i64, u32> = HashMap::new();
    let mut song = conn
        .prepare("SELECT name, artist, album, uri, image, duration_ms FROM songs WHERE id = ?1")?;
    let mut plays = conn.prepare(
        "SELECT ended_at, ms_played, song_id, flags, platform, country
         FROM plays WHERE owner = ?1 ORDER BY ended_at, id",
    )?;
    let mut rows = plays.query([owner])?;
    while let Some(r) = rows.next()? {
        let song_id: i64 = r.get(2)?;
        let track = match track_of_song.get(&song_id) {
            Some(&t) => t,
            None => {
                let found = song
                    .query_row([song_id], |s| {
                        let uri: String = s.get(3)?;
                        Ok(Track(
                            s.get(0)?,
                            c.artists.intern(text(s, 1)?),
                            c.albums.intern(text(s, 2)?),
                            (!uri.is_empty()).then_some(uri),
                            s.get(4)?,
                            s.get(5)?,
                        ))
                    })
                    .optional()?;
                // A play of a song that isn't there (the file was edited by hand) is left out.
                let Some(found) = found else { continue };
                let t = c.tracks.len() as u32;
                c.tracks.push(found);
                track_of_song.insert(song_id, t);
                t
            }
        };
        c.ts.push(r.get::<_, i64>(0)? as f64);
        c.ms.push(r.get::<_, i64>(1)?.clamp(0, u32::MAX as i64) as u32);
        c.track.push(track);
        c.flags.push(r.get::<_, i64>(3)?.clamp(0, 255) as u8);
        c.platform
            .push(c.platforms.intern_byte(text_or_null(r, 4)?));
        c.country.push(c.countries.intern_byte(text_or_null(r, 5)?));
    }
    Ok(c)
}

/// Lay out `load`'s answer.
fn encode(account: &Account, c: &Columns) -> Result<Vec<u8>, String> {
    let n = c.ts.len();
    let header = Header {
        n,
        tracks: &c.tracks,
        artists: &c.artists.names,
        albums: &c.albums.names,
        platforms: &c.platforms.names,
        countries: &c.countries.names,
        sources: stored_json(&account.sources, "[]"),
        podcast_ms: account.podcast_ms,
        podcast_plays: account.podcast_plays,
        updated_at: account.updated_at,
        extras: stored_json(&account.extras, "{}"),
    };
    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&[0; 4]);
    serde_json::to_writer(&mut out, &header).map_err(|e| e.to_string())?;
    // The UI's typed arrays need the columns to start 8-byte aligned.
    out.resize(out.len().next_multiple_of(8), b' ');
    let header_len = u32::try_from(out.len() - 8).map_err(|_| "This history is too large.")?;
    out[4..8].copy_from_slice(&header_len.to_le_bytes());
    out.reserve_exact(n * BYTES_PER_PLAY);
    for v in &c.ts {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for v in c.ms.iter().chain(&c.track) {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&c.flags);
    out.extend_from_slice(&c.platform);
    out.extend_from_slice(&c.country);
    Ok(out)
}

/// An account's history as one binary blob (the format is in docs/DATABASE.md), or an empty blob
/// when there is none.
fn load(conn: &Connection, owner: &str) -> Result<Vec<u8>, Failure> {
    check_owner(owner)?;
    let account = conn
        .query_row(
            "SELECT sources, podcast_ms, podcast_plays, updated_at, extras FROM accounts WHERE owner = ?1",
            [owner],
            |r| {
                Ok(Account {
                    sources: r.get(0)?,
                    podcast_ms: r.get(1)?,
                    podcast_plays: r.get(2)?,
                    updated_at: r.get(3)?,
                    extras: r.get(4)?,
                })
            },
        )
        .optional()?;
    let Some(account) = account else {
        return Ok(Vec::new());
    };
    let columns = read_plays(conn, owner)?;
    Ok(encode(&account, &columns)?)
}

fn drop_unused_songs(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM songs WHERE id NOT IN (SELECT song_id FROM plays)",
        [],
    )?;
    Ok(())
}

fn erase(conn: &mut Connection, owner: &str) -> rusqlite::Result<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute("DELETE FROM plays WHERE owner = ?1", [owner])?;
    tx.execute("DELETE FROM accounts WHERE owner = ?1", [owner])?;
    drop_unused_songs(&tx)?;
    tx.commit()
}

fn delete(conn: &mut Connection, owner: &str) -> Result<(), Failure> {
    check_owner(owner)?;
    // A rewrite still being staged holds this history's plays too.
    conn.execute_batch(DROP_STAGING)?;
    erase(conn, owner)?;
    // Leave nothing of the history in the files: VACUUM drops the free pages, and the checkpoint
    // empties the log. Also when there was nothing to erase: an earlier try may have deleted the
    // plays and then failed here (a full disk, another program writing).
    Ok(conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")?)
}

/// How many plays and songs the database holds.
fn counts(conn: &Connection) -> rusqlite::Result<(u64, u64)> {
    let count = |table: &str| {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| {
            r.get::<_, i64>(0)
        })
    };
    Ok((count("plays")? as u64, count("songs")? as u64))
}

#[tauri::command]
pub async fn history_load(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
) -> Result<tauri::ipc::Response, String> {
    db.run(move |conn| load(conn, &owner))
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn history_apply(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
    change: Change,
) -> Result<u64, String> {
    db.run(move |conn| apply(conn, &owner, &change)).await
}

/// Takes part of a full rewrite too large for one message; `history_apply` with `staged` finishes
/// it.
#[tauri::command]
pub async fn history_stage(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
    stage: StagePart,
) -> Result<u64, String> {
    db.run(move |conn| self::stage(conn, &owner, &stage)).await
}

#[tauri::command]
pub async fn history_delete(db: tauri::State<'_, HistoryDb>, owner: String) -> Result<(), String> {
    db.run(move |conn| delete(conn, &owner)).await
}

#[tauri::command]
pub async fn history_info(db: tauri::State<'_, HistoryDb>) -> Result<Info, String> {
    let path = db.path().unwrap_or_default();
    db.run(move |conn| {
        let (plays, songs) = counts(conn)?;
        let bytes = [path.clone(), database::sidecar(&path, "-wal")]
            .iter()
            .filter_map(|p| std::fs::metadata(p).ok())
            .map(|m| m.len())
            .sum();
        Ok(Info {
            path: path.display().to_string(),
            bytes,
            plays,
            songs,
        })
    })
    .await
}
