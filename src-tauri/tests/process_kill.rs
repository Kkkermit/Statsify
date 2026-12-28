//! The app killed while it writes, as Windows does when it shuts down or the installer updates it.
//!
//! Each test runs this binary again as a writer, told so by an environment variable, and kills it at
//! chosen moments. The writer notes each step it starts and finishes in a progress file, so what is
//! on disk must be exactly what its last finished step left, or the step it was in.

mod common;

use std::collections::HashMap;
use std::io::Write;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use common::{app_in, apply, call, count_plays, load_history, TempDir};
use serde_json::{json, Value};
use spotify_stats_lib::app_state::{self, AppState, Entries};
use spotify_stats_lib::history::{self, HistoryDb};
use tauri::Manager;

/// Set in the child: the folder it writes in, and the first step it makes.
const CHILD_DIR: &str = "SS_KILL_TEST_DIR";
const CHILD_FROM: &str = "SS_KILL_TEST_FROM";

/// A deterministic random number generator (xorshift), for the kill timings.
struct Random(u64);

impl Random {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

/// Run this same test in a child process as the writer, from step `from`.
fn spawn_writer(test: &str, dir: &Path, from: u64) -> Child {
    Command::new(std::env::current_exe().unwrap())
        .args(["--exact", test, "--nocapture", "--test-threads=1"])
        .env(CHILD_DIR, dir)
        .env(CHILD_FROM, from.to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap()
}

/// The writer's notes so far, without a line it was killed half-way through.
fn progress(dir: &Path) -> Vec<String> {
    let text = std::fs::read_to_string(dir.join("progress")).unwrap_or_default();
    let complete = text.rfind('\n').map_or("", |end| &text[..end]);
    complete
        .lines()
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect()
}

/// The last step the writer finished.
fn last_done(dir: &Path) -> Option<u64> {
    progress(dir)
        .iter()
        .rev()
        .find_map(|l| l.strip_prefix("done ").map(|n| n.parse().unwrap()))
}

/// Kill the writer the moment `path`, a short-lived file, exists; false if it never did.
fn kill_on_sight(child: &mut Child, path: &Path) -> bool {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !path.exists() {
        if Instant::now() > deadline || child.try_wait().unwrap().is_some() {
            child.kill().unwrap();
            child.wait().unwrap();
            return false;
        }
    }
    child.kill().unwrap();
    child.wait().unwrap();
    true
}

/// Kill the writer `delay` after it makes a note that satisfies `pick`.
fn kill_after(child: &mut Child, dir: &Path, pick: impl Fn(&str) -> bool, delay: Duration) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while !progress(dir).iter().any(|l| pick(l)) {
        assert!(Instant::now() < deadline, "the writer never got there");
        assert!(
            child.try_wait().unwrap().is_none(),
            "the writer stopped by itself"
        );
        std::thread::sleep(Duration::from_millis(1));
    }
    std::thread::sleep(delay);
    child.kill().unwrap();
    child.wait().unwrap();
}

/// Adds a line to the progress file.
fn note_taker(dir: &Path) -> impl FnMut(String) {
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("progress"))
        .unwrap();
    move |line| {
        // One write, so that a kill can cut only the last line short.
        file.write_all(format!("{line}\n").as_bytes()).unwrap();
    }
}

const T0: i64 = 1_500_000_000_000;
/// How far after the previous step's each step's plays start.
const STRIDE: i64 = 100_000_000;
const OTHER: &str = "someone-else";

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    /// A whole new history, staged in parts.
    Rewrite,
    Add,
    /// Some plays replaced by others.
    Swap,
    Erase,
}

fn kind(step: u64) -> Kind {
    match step % 6 {
        1 | 4 => Kind::Rewrite,
        2 | 5 => Kind::Add,
        3 => Kind::Swap,
        _ => Kind::Erase,
    }
}

/// When a play ended, and its song.
type Play = (i64, String);

/// What the account holds after `step` (nothing before the first).
fn state(step: u64) -> Vec<Play> {
    let mut plays: Vec<Play> = Vec::new();
    for s in 1..=step {
        let base = T0 + s as i64 * STRIDE;
        match kind(s) {
            Kind::Rewrite => {
                let n = 1_500 + (s * 7_919) % 4_000;
                plays = (0..n as i64)
                    .map(|i| (base + i * 1_000, format!("rewrite {s} song {}", i % 250)))
                    .collect();
            }
            Kind::Add => plays
                .extend((0..300).map(|i| (base + i * 1_000, format!("added {s} song {}", i % 30)))),
            Kind::Swap => {
                plays.sort();
                plays.drain(..plays.len().min(100));
                plays.extend((0..100).map(|i| (base + i * 1_000, format!("swapped {s} song {i}"))));
            }
            Kind::Erase => plays.clear(),
        }
    }
    plays.sort();
    plays
}

/// A play as the UI sends it (`PlayRow` in `app/history/diff.ts`).
fn row(play: &Play) -> serde_json::Value {
    serde_json::json!([
        play.0 as f64,
        180_000,
        play.1,
        "Artist",
        "Album",
        null,
        0,
        "windows",
        "GB",
        null,
        201_000
    ])
}

/// `a` without the plays of `b` (as multisets).
fn minus(a: &[Play], b: &[Play]) -> Vec<Play> {
    let mut left: HashMap<&Play, usize> = HashMap::new();
    for p in b {
        *left.entry(p).or_default() += 1;
    }
    a.iter()
        .filter(|p| match left.get_mut(p) {
            Some(n) if *n > 0 => {
                *n -= 1;
                false
            }
            _ => true,
        })
        .cloned()
        .collect()
}

/// The writer: makes every step from `from` on, as the UI would, until it is killed.
fn history_writer(dir: &Path, from: u64) {
    let (_app, window) = app_in(dir);
    let mut note = note_taker(dir);
    for step in from..=u64::MAX {
        let (before, after) = (state(step - 1), state(step));
        let updated_at = T0 + step as i64;
        note(format!("begin {step}"));
        match kind(step) {
            Kind::Rewrite => {
                let rows: Vec<Value> = after.iter().map(row).collect();
                let parts: Vec<&[Value]> = rows.chunks(500).collect();
                let (last, staged) = parts.split_last().unwrap();
                let id = format!("rewrite {step}");
                for (j, plays) in staged.iter().enumerate() {
                    let part = json!({ "id": id, "first": j == 0, "insert": plays });
                    let args = json!({ "owner": "me", "stage": part });
                    call(&window, "history_stage", args).unwrap();
                    note(format!("part {step} {j}"));
                }
                let staged = json!({ "id": id, "plays": rows.len() - last.len() });
                let change =
                    json!({ "replace": true, "insert": last, "delete": [], "staged": staged });
                apply(&window, "me", change, updated_at).unwrap();
            }
            Kind::Add | Kind::Swap => {
                let insert: Vec<_> = minus(&after, &before).iter().map(row).collect();
                let delete: Vec<_> = minus(&before, &after).iter().map(row).collect();
                let expect = json!({ "plays": before.len(), "updatedAt": updated_at - 1 });
                let change = json!({ "replace": false, "insert": insert, "delete": delete, "expect": expect });
                apply(&window, "me", change, updated_at).unwrap();
            }
            Kind::Erase => {
                call(&window, "history_delete", json!({ "owner": "me" })).unwrap();
            }
        }
        note(format!("done {step}"));
    }
}

/// What the file holds for `owner`, read with SQLite itself. Fails if the file isn't intact or holds
/// a song no play refers to.
fn on_disk(path: &Path, owner: &str) -> Vec<Play> {
    let conn = rusqlite::Connection::open(path).unwrap();
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    let orphans: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM songs WHERE id NOT IN (SELECT song_id FROM plays)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphans, 0, "songs without plays");
    let mut stmt = conn
        .prepare(
            "SELECT p.ended_at, s.name FROM plays p JOIN songs s ON s.id = p.song_id
             WHERE p.owner = ?1 ORDER BY p.ended_at, s.name",
        )
        .unwrap();
    let plays = stmt
        .query_map([owner], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<Vec<Play>, _>>()
        .unwrap();
    plays
}

#[test]
fn history_survives_being_killed_mid_save() {
    if let Ok(dir) = std::env::var(CHILD_DIR) {
        let from = std::env::var(CHILD_FROM).unwrap().parse().unwrap();
        return history_writer(Path::new(&dir), from);
    }
    let dir = TempDir::new("kill-history");
    let path = dir.join(history::FILE_NAME);
    // Someone else's history in the same file.
    let others: Vec<Play> = (0..400)
        .map(|i| {
            (
                T0 - 10_000_000 + i * 1_000,
                format!("other song {}", i % 40),
            )
        })
        .collect();
    {
        let (app, window) = app_in(&dir);
        let rows: Vec<Value> = others.iter().map(row).collect();
        let change = json!({ "replace": true, "insert": rows, "delete": [] });
        apply(&window, OTHER, change, T0).unwrap();
        app.state::<HistoryDb>().close();
    }
    let mut random = Random(0x5EED_0FC0_FFEE);
    let mut next = 1;
    let mut interrupted: HashMap<String, usize> = HashMap::new();
    for round in 0..40 {
        // Each round aims at another moment: between a rewrite's parts, or early in a step of each kind.
        let target = [
            Kind::Rewrite,
            Kind::Rewrite,
            Kind::Add,
            Kind::Swap,
            Kind::Erase,
        ][round % 5];
        let between_parts = round % 5 == 0;
        let mut child = spawn_writer("history_survives_being_killed_mid_save", &dir, next);
        let pick = |line: &str| {
            let mut words = line.split(' ');
            let (what, step) = (
                words.next().unwrap(),
                words.next().unwrap().parse::<u64>().unwrap(),
            );
            step >= next
                && kind(step) == target
                && what == if between_parts { "part" } else { "begin" }
        };
        let delay = Duration::from_micros(random.below(3_000));
        kill_after(&mut child, &dir, pick, delay);

        // What the last round found on disk counts as done: its writer may have finished a step
        // and been killed before noting it.
        let done = last_done(&dir).unwrap_or(0).max(next - 1);
        let held = on_disk(&path, "me");
        let step = if held == state(done) {
            done
        } else if held == state(done + 1) {
            done + 1
        } else {
            panic!(
                "round {round}: {} plays on disk, neither step {done} ({}) nor {} ({})",
                held.len(),
                state(done).len(),
                done + 1,
                state(done + 1).len()
            );
        };
        assert_eq!(on_disk(&path, OTHER), others);
        let unfinished = if step == done { done + 1 } else { done + 2 };
        *interrupted
            .entry(format!("{:?}", kind(unfinished)))
            .or_default() += 1;
        next = step + 1;
    }
    let (_app, window) = app_in(&dir);
    let loaded = count_plays(&load_history(&window, "me").unwrap());
    assert_eq!(loaded, state(next - 1).len() as u64);
    println!(
        "steps reached: {}, saves cut short by kind: {interrupted:?}",
        next - 1
    );
}

/// A value big enough that writing the file takes a moment, numbered by the save that wrote it.
fn settings(n: u64) -> String {
    format!("{n}:{}", "x".repeat(300_000))
}

fn state_in(dir: &Path) -> AppState {
    let state = AppState::new();
    state.set_path(dir.join(app_state::FILE_NAME));
    state
}

fn state_writer(dir: &Path, from: u64) {
    let state = state_in(dir);
    let mut note = note_taker(dir);
    for n in from..=u64::MAX {
        let changes = Entries::from([("ss.settings".into(), Some(settings(n)))]);
        note(format!("begin {n}"));
        state.save(changes).unwrap();
        note(format!("done {n}"));
    }
}

#[test]
fn saved_state_survives_being_killed_mid_save() {
    if let Ok(dir) = std::env::var(CHILD_DIR) {
        let from = std::env::var(CHILD_FROM).unwrap().parse().unwrap();
        return state_writer(Path::new(&dir), from);
    }
    let dir = TempDir::new("kill-state");
    let tmp = dir.join("app-state.json.tmp");
    let mut random = Random(0x0A11_57A7);
    let mut next = 1;
    // How many kills came while the new file was written, before it was in place, and after.
    let (mut writing, mut old, mut new) = (0, 0, 0);
    for round in 0..40 {
        let mid_write = round % 2 == 0;
        if mid_write {
            // Now, before a writer needs it.
            let _ = std::fs::remove_file(&tmp);
        }
        let mut child = spawn_writer("saved_state_survives_being_killed_mid_save", &dir, next);
        if mid_write {
            let seen = kill_on_sight(&mut child, &tmp);
            assert!(seen, "round {round}: no save started");
        } else {
            let pick = |line: &str| line == format!("begin {next}");
            let delay = Duration::from_micros(random.below(25_000));
            kill_after(&mut child, &dir, pick, delay);
        }
        let done = last_done(&dir).unwrap_or(0).max(next - 1);

        let saved = state_in(&dir).load().unwrap();
        let value = saved.entries.get("ss.settings").cloned().flatten();
        let n = match value {
            None => {
                assert_eq!(done, 0, "round {round}: the file is gone after save {done}");
                0
            }
            Some(v) => {
                let (n, rest) = v.split_once(':').unwrap();
                assert_eq!(rest.len(), 300_000, "round {round}: a value cut short");
                n.parse().unwrap()
            }
        };
        assert!(
            n == done || n == done + 1,
            "round {round}: save {n} after {done}"
        );
        match (mid_write, n == done) {
            (true, _) => writing += 1,
            (false, true) => old += 1,
            (false, false) => new += 1,
        }
        assert!(!dir.join("app-state.json.bad").exists());
        next = n.max(done) + 1;
    }
    // A temporary file left by a kill doesn't get in the way of the next save.
    std::fs::write(&tmp, b"{\"version\":1,\"entries\":{\"ss.settings\":\"half").unwrap();
    let changes = Entries::from([("ss.settings".into(), Some(settings(next)))]);
    state_in(&dir).save(changes).unwrap();
    assert!(!tmp.exists());
    assert_eq!(
        state_in(&dir).load().unwrap().entries.get("ss.settings"),
        Some(&Some(settings(next)))
    );
    println!("kills while the new file was written: {writing}, other kills before it was in place: {old}, after: {new}");
}
