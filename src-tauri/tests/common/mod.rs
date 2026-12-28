//! Shared by the IPC tests: the app on Tauri's mock runtime, under the shipped tauri.conf.json and
//! capabilities, and calls as the UI makes them.

// Each test file is a crate of its own and uses only part of this.
#![allow(dead_code, unused_imports)]

mod temp_dir;

use std::path::Path;

use serde_json::{json, Value};
use spotify_stats_lib::app_state::{self, AppState};
use spotify_stats_lib::history::{self, HistoryDb};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{get_ipc_response, mock_builder, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindow, WebviewWindowBuilder};

pub use temp_dir::TempDir;

pub type Window = WebviewWindow<MockRuntime>;

/// The app's own origin (on Windows it is http://tauri.localhost).
pub const APP_ORIGIN: &str = "tauri://localhost";

/// The app with every command it registers, and its "main" window, the one the capabilities grant.
pub fn app() -> (App<MockRuntime>, Window) {
    let context = tauri::generate_context!(test = true, assets = noop_assets());
    let app = spotify_stats_lib::with_commands(mock_builder())
        .build(context)
        .expect("the app builds");
    let window = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    (app, window)
}

/// The app, keeping its history and saved state in `dir`.
pub fn app_in(dir: &Path) -> (App<MockRuntime>, Window) {
    let (app, window) = app();
    app.state::<HistoryDb>()
        .set_path(dir.join(history::FILE_NAME));
    app.state::<AppState>()
        .set_path(dir.join(app_state::FILE_NAME));
    (app, window)
}

/// `invoke(cmd, args)` from a page at `origin`.
pub fn invoke_request(origin: &str, cmd: &str, args: Value) -> InvokeRequest {
    InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: origin.parse().unwrap(),
        body: InvokeBody::Json(args),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    }
}

/// What `request` is answered with, or the message `invoke` rejects with.
pub fn send(window: &Window, request: InvokeRequest) -> Result<InvokeResponseBody, String> {
    get_ipc_response(window, request)
        .map_err(|err| err.as_str().expect("errors are strings").to_string())
}

/// `invoke(cmd, args)` from the app's own page.
pub fn call(window: &Window, cmd: &str, args: Value) -> Result<Value, String> {
    send(window, invoke_request(APP_ORIGIN, cmd, args)).map(|answer| answer.deserialize().unwrap())
}

/// The history of `owner` as `history_load` answers with it.
pub fn load_history(window: &Window, owner: &str) -> Result<Vec<u8>, String> {
    let request = invoke_request(APP_ORIGIN, "history_load", json!({ "owner": owner }));
    match send(window, request)? {
        InvokeResponseBody::Raw(bytes) => Ok(bytes),
        InvokeResponseBody::Json(json) => panic!("expected a binary answer, got {json}"),
    }
}

/// The JSON header of a `history_load` answer, and the columns after it.
pub fn split_history(blob: &[u8]) -> (Value, &[u8]) {
    assert_eq!(&blob[..4], b"SSH1");
    let len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
    let (header, columns) = blob[8..].split_at(len);
    (serde_json::from_slice(header).unwrap(), columns)
}

/// How many plays a `history_load` answer holds.
pub fn count_plays(blob: &[u8]) -> u64 {
    if blob.is_empty() {
        return 0;
    }
    split_history(blob).0["n"].as_u64().unwrap()
}

/// `history_apply` with these fields of `change`, and the meta every save carries.
pub fn apply(
    window: &Window,
    owner: &str,
    mut change: Value,
    updated_at: i64,
) -> Result<u64, String> {
    change["meta"] =
        json!({ "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": updated_at });
    call(
        window,
        "history_apply",
        json!({ "owner": owner, "change": change }),
    )
    .map(|plays| plays.as_u64().unwrap())
}
