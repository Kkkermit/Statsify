//! What holds for every command the app registers: only the app's own pages may call it, arguments
//! of the wrong shape are an error rather than a crash, and it never works on the main thread.

mod common;

use common::{app, app_in, call, invoke_request, send, TempDir, APP_ORIGIN};
use serde_json::{json, Value};
use tauri::ipc::InvokeResponse;

/// Each command with the arguments the UI sends (`app/lib/platform.ts`, `lib/keptState.ts`,
/// `history/sqlite.ts`, `accountData/storage.ts`).
fn commands() -> Vec<(&'static str, Value)> {
    let owner = json!({ "owner": "me" });
    vec![
        ("app_info", json!({})),
        ("open_devtools", json!({})),
        ("oauth_listen", json!({ "port": 0, "expectedState": "s" })),
        ("oauth_cancel", json!({})),
        ("set_tray_tooltip", json!({ "text": "Song · Artist" })),
        ("history_load", owner.clone()),
        (
            "history_apply",
            json!({ "owner": "me", "change": empty_change() }),
        ),
        (
            "history_stage",
            json!({ "owner": "me", "stage": { "id": "rewrite-1", "first": true, "insert": [] } }),
        ),
        ("history_delete", owner.clone()),
        ("history_info", json!({})),
        ("account_data_load", owner.clone()),
        ("account_data_save", json!({ "owner": "me", "json": "{}" })),
        ("account_data_delete", owner),
        ("state_load", json!({})),
        (
            "state_save",
            json!({ "changes": { "ss.settings": "{}", "ss.demo": null } }),
        ),
        ("spotify_launch_hidden", json!({})),
        (
            "window_set_material",
            json!({ "material": "acrylic", "reassert": false }),
        ),
        ("update_check", json!({})),
        ("update_download", json!({})),
        ("update_cancel", json!({})),
        ("update_install", json!({})),
    ]
}

fn empty_change() -> Value {
    json!({ "replace": true, "insert": [], "delete": [],
        "meta": { "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1 } })
}

#[test]
fn no_command_answers_a_page_from_another_origin() {
    let (_app, window) = app();
    for (cmd, args) in commands() {
        for origin in [
            "https://evil.example",
            "https://open.spotify.com",
            "http://127.0.0.1:43821",
            "http://localhost:5173",
        ] {
            let refusal = match send(&window, invoke_request(origin, cmd, args.clone())) {
                Ok(answer) => panic!("{origin} called {cmd}: {answer:?}"),
                Err(message) => message,
            };
            // Tauri's access control refuses it, before the command sees its arguments.
            assert!(
                refusal.contains(&format!("{cmd} not allowed")),
                "{origin} → {cmd}: unexpected refusal {refusal}"
            );
        }
    }
    let info = call(&window, "app_info", json!({})).unwrap();
    assert_eq!(info["os"], std::env::consts::OS);
}

/// The updater plugin's own commands take a proxy, headers and a target from the page. The app's take
/// nothing, and are the only way in.
#[test]
fn the_updater_answers_only_through_the_apps_own_commands() {
    let (_app, window) = app();
    for cmd in ["check", "download", "install", "download_and_install"] {
        let cmd = format!("plugin:updater|{cmd}");
        let refusal = call(&window, &cmd, json!({})).unwrap_err();
        assert!(refusal.contains("not allowed"), "{cmd}: {refusal}");
    }
}

#[test]
fn arguments_of_the_wrong_shape_are_refused() {
    let (_app, window) = app();
    let bad = [
        ("oauth_listen", json!({})),
        (
            "oauth_listen",
            json!({ "port": "43821", "expectedState": "s" }),
        ),
        (
            "oauth_listen",
            json!({ "port": 65_536, "expectedState": "s" }),
        ),
        ("oauth_listen", json!({ "port": -1, "expectedState": "s" })),
        (
            "oauth_listen",
            json!({ "port": 43_821, "expectedState": null }),
        ),
        ("oauth_listen", json!({ "port": 0, "expectedState": 5 })),
        ("set_tray_tooltip", json!({})),
        ("set_tray_tooltip", json!({ "text": 5 })),
        ("set_tray_tooltip", json!({ "text": ["Song"] })),
        ("history_load", json!({})),
        ("history_load", json!({ "owner": { "id": "me" } })),
        ("history_delete", json!({ "owner": null })),
        ("history_apply", json!({ "owner": "me" })),
        ("history_apply", json!({ "owner": "me", "change": {} })),
        (
            "history_apply",
            json!({ "owner": 1, "change": empty_change() }),
        ),
        (
            "history_apply",
            json!({ "owner": "me", "change": { "replace": true } }),
        ),
        (
            "history_apply",
            json!({ "owner": "me", "change": { "replace": "yes" } }),
        ),
        ("history_stage", json!({ "owner": "me" })),
        (
            "history_stage",
            json!({ "owner": "me", "stage": { "id": "r", "first": "yes", "insert": [] } }),
        ),
        (
            "history_stage",
            json!({ "owner": "me", "stage": { "id": 5, "first": true, "insert": [] } }),
        ),
        ("account_data_load", json!({})),
        ("account_data_save", json!({ "owner": "me" })),
        (
            "account_data_save",
            json!({ "owner": "me", "json": { "version": 1 } }),
        ),
        ("account_data_delete", json!({ "owner": 5 })),
        (
            "window_set_material",
            json!({ "material": "glass", "reassert": false }),
        ),
        ("state_save", json!({})),
        ("state_save", json!({ "changes": ["ss.settings"] })),
        ("state_save", json!({ "changes": { "ss.settings": 5 } })),
        (
            "state_save",
            json!({ "changes": { "ss.settings": { "theme": "oled" } } }),
        ),
    ];
    for (cmd, args) in bad {
        let answer = send(&window, invoke_request(APP_ORIGIN, cmd, args.clone()));
        assert!(answer.is_err(), "{cmd} accepted {args}");
    }
    call(&window, "app_info", json!({})).expect("the app still answers");
}

/// IPC messages arrive on the main thread, where a sync command answers and freezes the window
/// meanwhile. Commands that read, write or wait must answer from a worker thread.
#[test]
fn commands_that_can_take_a_while_answer_off_the_calling_thread() {
    // Quick ones, one that would start a real Spotify, and those that need GitHub or a download.
    let skipped = [
        "app_info",
        "open_devtools",
        "set_tray_tooltip",
        "window_set_material",
        "spotify_launch_hidden",
        "update_check",
        "update_download",
        "update_cancel",
        "update_install",
    ];
    let dir = TempDir::new("threads");
    let (_app, window) = app_in(&dir);
    let caller = std::thread::current().id();
    for (cmd, args) in commands() {
        if skipped.contains(&cmd) {
            continue;
        }
        let (sender, answered) = std::sync::mpsc::sync_channel(1);
        window.clone().on_message(
            invoke_request(APP_ORIGIN, cmd, args),
            Box::new(move |_window, _cmd, response, _callback, _error| {
                let ok = matches!(response, InvokeResponse::Ok(_));
                sender.send((std::thread::current().id(), ok)).unwrap();
            }),
        );
        let (thread, ok) = answered.recv().expect("the command answers");
        assert!(ok, "{cmd} failed");
        assert_ne!(thread, caller, "{cmd} ran on the calling thread");
    }
}
