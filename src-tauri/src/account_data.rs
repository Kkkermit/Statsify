//! What the user chose to keep of a Spotify data export (`app/accountData/`): one JSON text per
//! account, in the history database.
//!
//! The first save makes the table, rather than a new schema version: an older Statsify refuses a file
//! whose version it doesn't know, but ignores a table it doesn't know.

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::de::IgnoredAny;

use crate::history::{check_owner, Failure, HistoryDb};

const TABLE: &str = r#"
CREATE TABLE IF NOT EXISTS account_data (
    owner TEXT PRIMARY KEY NOT NULL,   -- Spotify user id
    data  TEXT NOT NULL                -- JSON: what was kept of a data export
);
"#;
/// Largest JSON accepted: several times what a very large library and years of searches take.
const MAX_JSON: usize = 64 * 1024 * 1024;

fn has_table(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_data')",
        [],
        |r| r.get(0),
    )
}

fn check_json(json: &str) -> Result<(), Failure> {
    if json.len() > MAX_JSON {
        return Err("This is more than Statsify can keep from an export. Keep fewer parts.".into());
    }
    if !json.starts_with('{') || serde_json::from_str::<IgnoredAny>(json).is_err() {
        return Err("Invalid account data.".into());
    }
    Ok(())
}

fn load(conn: &Connection, owner: &str) -> Result<Option<String>, Failure> {
    check_owner(owner)?;
    if !has_table(conn)? {
        return Ok(None);
    }
    let data = conn
        .query_row(
            "SELECT data FROM account_data WHERE owner = ?1",
            [owner],
            // Anything but text (edited by hand) counts as nothing kept; the next save replaces it.
            |r| Ok(r.get_ref(0)?.as_str().ok().map(String::from)),
        )
        .optional()?;
    Ok(data.flatten())
}

fn save(conn: &mut Connection, owner: &str, json: &str) -> Result<(), Failure> {
    check_owner(owner)?;
    check_json(json)?;
    // A part the user removes must leave no trace: secure_delete overwrites the old text, and the
    // checkpoint empties the log. VACUUM would copy the whole history for every change.
    conn.pragma_update(None, "secure_delete", "ON")?;
    let saved = replace(conn, owner, json);
    let _ = conn.pragma_update(None, "secure_delete", "OFF");
    saved?;
    // Another program reading the file can stop this. Quitting empties the log then.
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    Ok(())
}

fn replace(conn: &mut Connection, owner: &str, json: &str) -> rusqlite::Result<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(TABLE)?;
    tx.execute(
        "INSERT INTO account_data (owner, data) VALUES (?1, ?2)
         ON CONFLICT (owner) DO UPDATE SET data = excluded.data",
        params![owner, json],
    )?;
    tx.commit()
}

fn delete(conn: &Connection, owner: &str) -> Result<(), Failure> {
    check_owner(owner)?;
    if !has_table(conn)? {
        return Ok(());
    }
    conn.execute("DELETE FROM account_data WHERE owner = ?1", [owner])?;
    // Also when there was nothing to delete, for the reason in `history::delete`.
    Ok(conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")?)
}

#[tauri::command]
pub async fn account_data_load(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
) -> Result<Option<String>, String> {
    db.run(move |conn| load(conn, &owner)).await
}

#[tauri::command]
pub async fn account_data_save(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
    json: String,
) -> Result<(), String> {
    db.run(move |conn| save(conn, &owner, &json)).await
}

#[tauri::command]
pub async fn account_data_delete(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
) -> Result<(), String> {
    db.run(move |conn| delete(conn, &owner)).await
}
