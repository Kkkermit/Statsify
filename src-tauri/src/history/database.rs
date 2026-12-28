//! The history database file: its schema and upgrades, opening it safely, and the one shared
//! connection. The schema is documented in `docs/DATABASE.md`.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::config::DbConfig;
use rusqlite::ffi::ErrorCode;
use rusqlite::{Connection, Transaction, TransactionBehavior};

use crate::lock::lock;

pub const FILE_NAME: &str = "listening-history.sqlite3";
/// Bumped when the schema changes; `migrate` upgrades older files in place.
pub(super) const SCHEMA_VERSION: i32 = 3;
/// How long a command waits for another program (a database browser, say) to finish writing.
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
/// Size the write-ahead log is cut back to once its contents are in the file. A first import
/// makes it as large as the whole history, and SQLite would keep it that size until the app quits.
pub(super) const LOG_LIMIT: i64 = 16 * 1024 * 1024;

pub(super) const SCHEMA: &str = r#"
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

/// Why a command failed.
#[derive(Debug)]
pub(crate) enum Failure {
    /// Input or a state the command refuses, as a sentence for the UI.
    Refused(String),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for Failure {
    fn from(err: rusqlite::Error) -> Self {
        Failure::Db(err)
    }
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Failure::Refused(message)
    }
}

impl From<&str> for Failure {
    fn from(message: &str) -> Self {
        Failure::Refused(message.into())
    }
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Failure::Refused(message) => f.write_str(message),
            Failure::Db(err) => f.write_str(&db_error(err)),
        }
    }
}

impl Failure {
    /// Whether the next command should open the file afresh. A connection opened on a read-only,
    /// damaged or unreadable file stays that way, so a file put right would only be noticed
    /// after a restart. Another program's lock passes by itself.
    pub(super) fn needs_reopen(&self) -> bool {
        match self {
            Failure::Refused(_) => false,
            Failure::Db(err) => !matches!(
                err.sqlite_error_code(),
                Some(
                    ErrorCode::DatabaseBusy
                        | ErrorCode::DatabaseLocked
                        | ErrorCode::ConstraintViolation
                )
            ),
        }
    }
}

/// A database error as a sentence the UI can show, with SQLite's own words for the developer log.
pub(super) fn db_error(err: &rusqlite::Error) -> String {
    let what = match err.sqlite_error_code() {
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => {
            "The history database is in use by another program"
        }
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => {
            "The history database file is damaged"
        }
        Some(ErrorCode::DiskFull) => "The disk is full",
        Some(ErrorCode::ReadOnly | ErrorCode::PermissionDenied) => {
            "The history database file can't be written to"
        }
        Some(ErrorCode::CannotOpen) => "The history database file can't be opened",
        _ => "The history database failed",
    };
    format!("{what} ({err}).")
}

/// `path` with `suffix` added to its name, as SQLite names its `-wal` and `-shm` files.
pub(super) fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path.as_os_str());
    name.push(suffix);
    PathBuf::from(name)
}

/// SQLite takes a missing or empty file for a new database and deletes the write-ahead log
/// beside it. The app never leaves a log without its file, so here the file was lost or moved
/// away and the log may hold the latest plays.
fn refuse_orphaned_log(path: &Path) -> Result<(), Failure> {
    let empty = match std::fs::metadata(path) {
        Ok(meta) => meta.len() == 0,
        Err(err) => err.kind() == std::io::ErrorKind::NotFound,
    };
    let log = sidecar(path, "-wal");
    if empty && std::fs::metadata(&log).is_ok_and(|meta| meta.len() > 0) {
        let name = log.file_name().unwrap_or_default().to_string_lossy();
        return Err(Failure::Refused(format!(
            "The history database file is missing or empty, but its log ({name}) is still there. Put the file back from a backup, or move the log away to start a new history."
        )));
    }
    Ok(())
}

/// SQLite creates the log and its index with the database file's permissions. Created while the
/// file was read-only, they would keep the database read-only after the file is writable again.
fn match_sidecar_permissions(path: &Path) {
    let Ok(file) = std::fs::metadata(path) else {
        return;
    };
    if file.permissions().readonly() {
        return;
    }
    for suffix in ["-wal", "-shm"] {
        let side = sidecar(path, suffix);
        if std::fs::metadata(&side).is_ok_and(|m| m.permissions().readonly()) {
            let _ = std::fs::set_permissions(&side, file.permissions());
        }
    }
}

pub(super) fn open(path: &Path) -> Result<Connection, Failure> {
    refuse_orphaned_log(path)?;
    match_sidecar_permissions(path);
    let conn = Connection::open(path)?;
    // Closing folds the log into the file, which must not happen to a file from a newer Statsify:
    // `migrate` refuses those untouched, log and all.
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    migrate(&conn)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, false)?;
    // With WAL, NORMAL can lose only the last save in a power cut and syncs far less often.
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.pragma_update(None, "journal_size_limit", LOG_LIMIT)?;
    Ok(conn)
}

pub(super) fn has_column(conn: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let mut names = stmt.query_map([], |r| r.get::<_, String>(1))?;
    names.try_fold(false, |found, name| Ok(found || name? == column))
}

/// Create or upgrade the schema. One transaction, so a crash mid-upgrade leaves the old
/// version intact; each step is also safe to repeat.
pub(super) fn migrate(conn: &Connection) -> Result<(), Failure> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    let version: i32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version > SCHEMA_VERSION {
        return Err(Failure::Refused(format!(
            "This history file is from a newer version of Statsify (schema {version}). Update Statsify to use it."
        )));
    }
    if version == SCHEMA_VERSION {
        return Ok(());
    }
    let step = || -> rusqlite::Result<()> {
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
        // Creates what is missing: everything in a new file, the `plays_song` index (v3) in an
        // older one.
        tx.execute_batch(SCHEMA)?;
        // v1 -> v2: per-account extras (podcast log).
        if !has_column(&tx, "accounts", "extras")? {
            tx.execute_batch("ALTER TABLE accounts ADD COLUMN extras TEXT NOT NULL DEFAULT '{}';")?;
        }
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.commit()
    };
    Ok(step()?)
}

/// Which file a path names (device and inode). Linux and macOS let a file be deleted, moved or
/// replaced while the database has it open, and the connection then goes on writing to a file
/// that is gone once the app quits. Windows refuses all three.
#[derive(Clone, Copy, Debug, PartialEq)]
struct FileId(u64, u64);

fn file_id(path: &Path) -> std::io::Result<Option<FileId>> {
    let meta = std::fs::metadata(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(Some(FileId(meta.dev(), meta.ino())))
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        Ok(None)
    }
}

/// The open database and the files it opened.
struct OpenDatabase {
    conn: Connection,
    file: Option<FileId>,
    /// The write-ahead log, once SQLite has created it.
    log: Option<FileId>,
}

/// What to do with a connection after `OpenDatabase::check_files`.
enum NextStep {
    KeepUsing,
    Reopen,
    /// Reopen, and delete the closed connection's log and index first: they lie beside a file
    /// they don't belong to.
    ReopenWithoutLog,
}

impl OpenDatabase {
    /// Save what only this connection still holds if its files were deleted, moved or replaced: a
    /// missing file is written out again, a missing log folded into the file.
    fn check_files(&mut self, path: &Path) -> Result<NextStep, String> {
        let log_path = sidecar(path, "-wal");
        let own_log = self.log.is_some() && file_id(&log_path).ok().flatten() == self.log;
        let file_moved = match file_id(path) {
            Ok(id) if id == self.file => {
                if own_log || self.log.is_none() {
                    return Ok(NextStep::KeepUsing);
                }
                self.conn
                    .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                    .map_err(|e| db_error(&e))?;
                false
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir)
                        .map_err(|e| format!("Couldn't create the history folder: {e}"))?;
                }
                self.conn
                    .execute("VACUUM INTO ?1", [FileName(path)])
                    .map_err(|e| {
                        format!(
                            "The history database file was deleted while Statsify was running, and couldn't be written again: {}",
                            db_error(&e)
                        )
                    })?;
                true
            }
            // Another file in its place (a backup put back) is the one used from here on.
            _ => true,
        };
        // Closing must not touch a log that has this one's name but belongs to another file.
        let _ = self
            .conn
            .set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true);
        // SQLite neither folds in nor deletes the log of a file that was moved: left there, it
        // would be read as the new file's log.
        Ok(if file_moved && own_log {
            NextStep::ReopenWithoutLog
        } else {
            NextStep::Reopen
        })
    }
}

/// A path as SQL text, by its bytes: Linux and macOS paths needn't be UTF-8, nor does SQLite mind.
struct FileName<'a>(&'a Path);

impl rusqlite::ToSql for FileName<'_> {
    fn to_sql(&self, assign: rusqlite::types::Assign) -> rusqlite::Result<()> {
        #[cfg(unix)]
        let bytes = {
            use std::os::unix::ffi::OsStrExt;
            self.0.as_os_str().as_bytes()
        };
        #[cfg(not(unix))]
        let bytes = self
            .0
            .to_str()
            .ok_or_else(|| rusqlite::Error::InvalidPath(self.0.to_path_buf()))?
            .as_bytes();
        rusqlite::types::ValueRef::Text(bytes).to_sql(assign)
    }
}

#[derive(Default)]
struct Shared {
    path: Mutex<Option<PathBuf>>,
    open: Mutex<Option<OpenDatabase>>,
}

/// A handle to the database, which opens on first use. Clones share one connection.
#[derive(Clone, Default)]
pub struct HistoryDb(Arc<Shared>);

impl HistoryDb {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_path(&self, path: PathBuf) {
        *lock(&self.0.path) = Some(path);
    }

    /// Close the database once any running command is done. SQLite then folds the write-ahead
    /// log into the file, so a backup of the file alone is the whole history. A later command
    /// opens it again.
    pub fn close(&self) {
        drop(lock(&self.0.open).take());
    }

    /// Run `f` with the connection, one call at a time, opening the database if it isn't open.
    /// After a failure that opening it again could cure, the next call does so.
    pub(super) fn with<T>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T, Failure>,
    ) -> Result<T, String> {
        let mut guard = lock(&self.0.open);
        let path = self.path().ok_or("History storage isn't ready.")?;
        if let Some(open) = guard.as_mut() {
            match open.check_files(&path)? {
                NextStep::KeepUsing => {}
                NextStep::Reopen => *guard = None,
                NextStep::ReopenWithoutLog => {
                    *guard = None;
                    for suffix in ["-wal", "-shm"] {
                        let _ = std::fs::remove_file(sidecar(&path, suffix));
                    }
                }
            }
        }
        let database = match &mut *guard {
            Some(database) => database,
            closed => {
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir)
                        .map_err(|e| format!("Couldn't create the history folder: {e}"))?;
                }
                let conn = open(&path).map_err(|e| e.to_string())?;
                let file = file_id(&path).ok().flatten();
                closed.insert(OpenDatabase {
                    conn,
                    file,
                    log: None,
                })
            }
        };
        let result = f(&mut database.conn);
        if database.log.is_none() {
            database.log = file_id(&sidecar(&path, "-wal")).ok().flatten();
        }
        match result {
            Ok(value) => Ok(value),
            Err(failure) => {
                if failure.needs_reopen() {
                    *guard = None;
                }
                Err(failure.to_string())
            }
        }
    }

    pub(super) fn path(&self) -> Option<PathBuf> {
        lock(&self.0.path).clone()
    }

    /// Run `f` on a blocking worker thread with the open connection.
    pub(crate) async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T, Failure> + Send + 'static,
    ) -> Result<T, String> {
        let db = self.clone();
        tauri::async_runtime::spawn_blocking(move || db.with(f))
            .await
            .map_err(|e| format!("The history task failed: {e}"))?
    }
}
