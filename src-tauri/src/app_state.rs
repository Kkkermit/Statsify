//! A copy of the UI's state (settings, the sign-in, folders and pins...) in `app-state.json`, in the
//! app's local data folder.
//!
//! The WebView writes its localStorage to disk a while after each change, and Windows ends the app at
//! once when it shuts down or the installer updates it (tao answers `WM_ENDSESSION` with
//! `process::exit`), so the WebView can lose its latest writes or all of them. This file is written
//! as soon as the UI asks, and on start-up the UI puts back what is missing
//! (`app/lib/keptState.ts`).
//!
//! An entry is a localStorage key and its value, or `null` for a key the UI removed, so that a
//! removal the WebView lost can't bring the key back. Every write counts up a `generation`, which
//! the UI notes in localStorage: a WebView behind the file lost writes, and one level with it but
//! different was changed by an older Statsify that doesn't keep the file.

use std::collections::BTreeMap;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::lock::lock;

pub const FILE_NAME: &str = "app-state.json";
const VERSION: u32 = 1;
/// Longest key accepted, in bytes.
const MAX_KEY: usize = 64;
/// Largest value accepted, in bytes.
const MAX_VALUE: usize = 1024 * 1024;
/// Largest total of all keys and values, in bytes.
const MAX_TOTAL: usize = 4 * 1024 * 1024;
/// Most keys kept, removed ones included.
const MAX_KEYS: usize = 64;

/// Key → value, or `None` for a key the UI removed.
pub type Entries = BTreeMap<String, Option<String>>;

#[derive(Serialize, Deserialize)]
struct StateFile {
    version: u32,
    /// Files from before generations count as 0.
    #[serde(default)]
    generation: u64,
    entries: Entries,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Saved {
    /// How many times the file has been written.
    pub generation: u64,
    pub entries: Entries,
}

fn valid_key(key: &str) -> bool {
    key.len() <= MAX_KEY
        && key.len() > "ss.".len()
        && key.starts_with("ss.")
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

fn total_bytes(entries: &Entries) -> usize {
    entries
        .iter()
        .map(|(k, v)| k.len() + v.as_ref().map_or(0, String::len))
        .sum()
}

enum Parsed {
    Saved(Saved),
    /// The format version of a newer Statsify.
    Newer(u32),
    Invalid,
}

#[derive(Deserialize)]
struct VersionOnly {
    version: u32,
}

/// What a file holds, keeping only entries the UI could have saved.
fn parse(bytes: &[u8]) -> Parsed {
    // The version first: a newer format needn't parse as this one.
    if let Ok(VersionOnly { version }) = serde_json::from_slice(bytes) {
        if version > VERSION {
            return Parsed::Newer(version);
        }
    }
    match parse_current(bytes) {
        Some(saved) => Parsed::Saved(saved),
        None => Parsed::Invalid,
    }
}

fn parse_current(bytes: &[u8]) -> Option<Saved> {
    let file: StateFile = serde_json::from_slice(bytes).ok()?;
    let mut entries: Entries = file
        .entries
        .into_iter()
        .filter(|(k, v)| valid_key(k) && v.as_ref().is_none_or(|v| v.len() <= MAX_VALUE))
        .collect();
    // A file edited by hand can be bigger than the UI would make it.
    while entries.len() > MAX_KEYS || total_bytes(&entries) > MAX_TOTAL {
        entries.pop_last();
    }
    Some(Saved {
        generation: file.generation,
        entries,
    })
}

/// Write a new file, flush it to disk and rename it over `path`, which is therefore always whole.
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        // It holds the Spotify sign-in. On Windows, AppData is private to the user already.
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&tmp)?;
        let written = file.write_all(bytes).and_then(|()| file.sync_all());
        if let Err(err) = written {
            // On a full disk, a half-written copy would take more of the room that is left.
            drop(file);
            let _ = std::fs::remove_file(&tmp);
            return Err(err);
        }
    }
    // Windows refuses to replace a file while another program (an antivirus, a backup) reads it.
    let mut attempt = 0;
    loop {
        match std::fs::rename(&tmp, path) {
            Ok(()) => break,
            Err(_) if attempt < 4 => {
                attempt += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                let _ = std::fs::remove_file(&tmp);
                return Err(e);
            }
        }
    }
    // The rename is on disk only once the folder is (NTFS journals it).
    #[cfg(unix)]
    if let Some(dir) = path.parent() {
        if let Ok(dir) = std::fs::File::open(dir) {
            let _ = dir.sync_all();
        }
    }
    Ok(())
}

#[derive(Default)]
struct Inner {
    path: Option<PathBuf>,
    /// What the file holds; `None` until it is read.
    saved: Option<Saved>,
}

/// A handle to the saved state. Clones share it.
#[derive(Clone, Default)]
pub struct AppState(Arc<Mutex<Inner>>);

impl AppState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_path(&self, path: PathBuf) {
        let mut inner = lock(&self.0);
        inner.path = Some(path);
        inner.saved = None;
    }

    /// Everything saved. A missing file is an empty one, and one that isn't valid is set aside as
    /// `app-state.json.bad`. One that can't be read (locked, no permission) is an error, for saving
    /// too, so that it is never replaced by a file that lacks what it held.
    pub fn load(&self) -> Result<Saved, String> {
        let mut inner = lock(&self.0);
        Ok(Self::saved(&mut inner)?.clone())
    }

    /// Apply `changes` (`None` removes a key) and write the file, unless nothing changed. Returns
    /// the file's generation.
    pub fn save(&self, changes: Entries) -> Result<u64, String> {
        if let Some((key, _)) = changes.iter().find(|(k, _)| !valid_key(k)) {
            return Err(format!(
                "Can't save \"{}\": not a Statsify setting.",
                key.escape_debug()
            ));
        }
        if changes
            .values()
            .any(|v| v.as_ref().is_some_and(|v| v.len() > MAX_VALUE))
        {
            return Err("A setting is too large to save.".into());
        }
        let mut inner = lock(&self.0);
        let path = inner.path.clone().ok_or("Settings storage isn't ready.")?;
        let current = Self::saved(&mut inner)?;
        let mut next = current.entries.clone();
        next.extend(changes);
        if next == current.entries {
            return Ok(current.generation);
        }
        if next.len() > MAX_KEYS || total_bytes(&next) > MAX_TOTAL {
            return Err("Too much to save: the settings file is full.".into());
        }
        let generation = current.generation + 1;
        let bytes = serde_json::to_vec(&StateFile {
            version: VERSION,
            generation,
            entries: next.clone(),
        })
        .map_err(|e| format!("Couldn't save the settings: {e}"))?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| format!("Couldn't create the settings folder: {e}"))?;
        }
        write_atomic(&path, &bytes).map_err(|e| format!("Couldn't save the settings: {e}"))?;
        inner.saved = Some(Saved {
            generation,
            entries: next,
        });
        Ok(generation)
    }

    fn saved(inner: &mut Inner) -> Result<&Saved, String> {
        if inner.saved.is_none() {
            let path = inner.path.clone().ok_or("Settings storage isn't ready.")?;
            let saved = match std::fs::read(&path) {
                Ok(bytes) => match parse(&bytes) {
                    Parsed::Saved(saved) => saved,
                    Parsed::Newer(version) => {
                        return Err(format!(
                            "The saved settings are from a newer version of Statsify (format {version}). Update Statsify to use them."
                        ))
                    }
                    Parsed::Invalid => {
                        let _ = std::fs::rename(&path, path.with_extension("json.bad"));
                        Saved::default()
                    }
                },
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Saved::default(),
                Err(e) => return Err(format!("Couldn't read the saved settings: {e}")),
            };
            inner.saved = Some(saved);
        }
        Ok(inner.saved.as_ref().expect("the file was just read"))
    }

    /// Run `f` on a blocking worker thread, so that the disk never holds up the window.
    async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&AppState) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let state = self.clone();
        tauri::async_runtime::spawn_blocking(move || f(&state))
            .await
            .map_err(|e| format!("The settings task failed: {e}"))?
    }
}

#[tauri::command]
pub async fn state_load(state: tauri::State<'_, AppState>) -> Result<Saved, String> {
    state.run(AppState::load).await
}

#[tauri::command]
pub async fn state_save(
    state: tauri::State<'_, AppState>,
    changes: Entries,
) -> Result<u64, String> {
    state.run(move |s| s.save(changes)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::temp_dir::TempDir;

    fn state_in(dir: &Path) -> AppState {
        let state = AppState::new();
        state.set_path(dir.join(FILE_NAME));
        state
    }

    fn entries(pairs: &[(&str, Option<&str>)]) -> Entries {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.map(str::to_string)))
            .collect()
    }

    #[test]
    fn nothing_saved_yet_is_empty_and_writes_no_file() {
        let dir = TempDir::new("empty");
        let state = state_in(&dir);
        assert!(state.load().unwrap().entries.is_empty());
        state.save(Entries::new()).unwrap();
        assert!(!dir.join(FILE_NAME).exists());
    }

    #[test]
    fn saves_survive_a_restart_and_removals_are_remembered() {
        let dir = TempDir::new("restart");
        let state = state_in(&dir);
        state
            .save(entries(&[
                (
                    "ss.settings",
                    Some(r#"{"state":{"theme":"oled"},"version":2}"#),
                ),
                ("ss.auth", Some(r#"{"refreshToken":"r1"}"#)),
            ]))
            .unwrap();
        state
            .save(entries(&[("ss.auth", Some(r#"{"refreshToken":"r2"}"#))]))
            .unwrap();
        state.save(entries(&[("ss.demo", None)])).unwrap();

        let loaded = state_in(&dir).load().unwrap().entries;
        assert_eq!(
            loaded,
            entries(&[
                ("ss.auth", Some(r#"{"refreshToken":"r2"}"#)),
                ("ss.demo", None),
                (
                    "ss.settings",
                    Some(r#"{"state":{"theme":"oled"},"version":2}"#)
                ),
            ])
        );
        state.save(entries(&[("ss.auth", None)])).unwrap();
        assert_eq!(
            state_in(&dir).load().unwrap().entries.get("ss.auth"),
            Some(&None)
        );
        assert!(!dir.join("app-state.json.tmp").exists());
    }

    #[test]
    fn every_write_counts_up_the_generation_and_a_restart_reads_it() {
        let dir = TempDir::new("generation");
        let state = state_in(&dir);
        assert_eq!(state.load().unwrap().generation, 0);
        assert_eq!(
            state.save(entries(&[("ss.demo", Some("true"))])).unwrap(),
            1
        );
        // Nothing changed, so nothing is written.
        assert_eq!(
            state.save(entries(&[("ss.demo", Some("true"))])).unwrap(),
            1
        );
        assert_eq!(state.save(entries(&[("ss.demo", None)])).unwrap(), 2);
        assert_eq!(state_in(&dir).load().unwrap().generation, 2);
        // The first files had no generation.
        std::fs::write(
            dir.join(FILE_NAME),
            r#"{"version":1,"entries":{"ss.demo":"true"}}"#,
        )
        .unwrap();
        let old = state_in(&dir);
        assert_eq!(old.load().unwrap().generation, 0);
        assert_eq!(old.save(entries(&[("ss.demo", None)])).unwrap(), 1);
    }

    #[test]
    fn refuses_keys_and_values_the_ui_never_writes() {
        let dir = TempDir::new("refuse");
        let state = state_in(&dir);
        for key in [
            "",
            "ss.",
            "theme",
            "SS.settings",
            "ss.a b",
            "ss.ü",
            "ss.x/../y",
            &format!("ss.{}", "a".repeat(64)),
        ] {
            assert!(
                state.save(entries(&[(key, Some("1"))])).is_err(),
                "{key:?} is refused"
            );
        }
        let big = "x".repeat(MAX_VALUE + 1);
        assert!(state.save(entries(&[("ss.settings", Some(&big))])).is_err());
        // One bad key refuses the whole call.
        assert!(state
            .save(entries(&[("ss.settings", Some("{}")), ("nope", Some("1"))]))
            .is_err());
        assert!(state.load().unwrap().entries.is_empty());
    }

    #[test]
    fn the_file_never_grows_past_its_limits() {
        let dir = TempDir::new("limits");
        let state = state_in(&dir);
        for i in 0..MAX_KEYS {
            state
                .save(entries(&[(&format!("ss.k{i}"), Some("v"))]))
                .unwrap();
        }
        assert!(state.save(entries(&[("ss.one-more", Some("v"))])).is_err());
        // Changing a key it already holds still works.
        state.save(entries(&[("ss.k0", Some("w"))])).unwrap();

        let dir = TempDir::new("limits-total");
        let state = state_in(&dir);
        let value = "x".repeat(MAX_VALUE);
        for i in 0..4 {
            let _ = state.save(entries(&[(&format!("ss.big{i}"), Some(&value))]));
        }
        assert!(total_bytes(&state.load().unwrap().entries) <= MAX_TOTAL);
    }

    #[test]
    fn a_damaged_file_is_set_aside_and_saving_starts_again() {
        let dir = TempDir::new("damaged");
        std::fs::write(
            dir.join(FILE_NAME),
            b"{\"version\":1,\"entries\":{\"ss.settings\":",
        )
        .unwrap();
        let state = state_in(&dir);
        assert!(state.load().unwrap().entries.is_empty());
        assert!(dir.join("app-state.json.bad").exists());
        state.save(entries(&[("ss.settings", Some("{}"))])).unwrap();
        assert_eq!(state_in(&dir).load().unwrap().entries.len(), 1);
    }

    #[test]
    fn a_file_edited_by_hand_keeps_only_what_the_ui_could_have_saved() {
        let dir = TempDir::new("edited");
        let file = serde_json::json!({
            "version": 1,
            "entries": { "ss.settings": "{}", "../escape": "1", "ss.ok": null }
        });
        std::fs::write(dir.join(FILE_NAME), file.to_string()).unwrap();
        assert_eq!(
            state_in(&dir).load().unwrap().entries,
            entries(&[("ss.ok", None), ("ss.settings", Some("{}"))])
        );
        // A value of the wrong type makes the whole file invalid.
        std::fs::write(
            dir.join(FILE_NAME),
            r#"{"version":1,"entries":{"ss.settings":3}}"#,
        )
        .unwrap();
        assert!(state_in(&dir).load().unwrap().entries.is_empty());
    }

    #[test]
    fn a_file_from_a_newer_version_is_neither_read_nor_replaced() {
        let dir = TempDir::new("newer");
        let path = dir.join(FILE_NAME);
        for newer in [
            r#"{"version":2,"generation":9,"entries":{"ss.settings":"{}"},"more":{}}"#,
            r#"{"version":2,"layout":["something else entirely"]}"#,
        ] {
            std::fs::write(&path, newer).unwrap();
            let state = state_in(&dir);
            let refused = state.load().unwrap_err();
            assert!(refused.contains("newer version"), "{refused}");
            assert!(state.save(entries(&[("ss.demo", Some("true"))])).is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), newer);
            assert!(!dir.join("app-state.json.bad").exists());
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_full_disk_leaves_the_file_as_it_was_and_no_partial_copy() {
        let dir = TempDir::new("full");
        let state = state_in(&dir);
        state.save(entries(&[("ss.settings", Some("{}"))])).unwrap();
        // Writing to /dev/full fails as a full disk does.
        let tmp = dir.join("app-state.json.tmp");
        std::os::unix::fs::symlink("/dev/full", &tmp).unwrap();
        let err = state
            .save(entries(&[("ss.settings", Some("{\"theme\":\"oled\"}"))]))
            .unwrap_err();
        assert!(err.contains("No space left"), "{err}");
        assert!(
            std::fs::symlink_metadata(&tmp).is_err(),
            "the copy is left behind"
        );
        assert_eq!(
            state_in(&dir).load().unwrap().entries.get("ss.settings"),
            Some(&Some("{}".to_string()))
        );
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_can_read_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TempDir::new("mode");
        state_in(&dir)
            .save(entries(&[("ss.auth", Some("{}"))]))
            .unwrap();
        let mode = std::fs::metadata(dir.join(FILE_NAME))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o077, 0, "no access for group or others ({mode:o})");
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_cant_be_read_is_never_replaced() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TempDir::new("unreadable");
        state_in(&dir)
            .save(entries(&[("ss.settings", Some("{\"theme\":\"oled\"}"))]))
            .unwrap();
        let path = dir.join(FILE_NAME);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
        // Root reads anything.
        if std::fs::read(&path).is_err() {
            let state = state_in(&dir);
            assert!(state.load().is_err());
            assert!(state.save(entries(&[("ss.demo", Some("true"))])).is_err());
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
            assert_eq!(
                state.load().unwrap().entries.len(),
                1,
                "read again once it can be"
            );
        }
    }
}
