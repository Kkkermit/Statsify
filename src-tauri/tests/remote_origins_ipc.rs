//! Every command the app registers (`with_commands`, the list `run()` uses), called through
//! Tauri's IPC layer with the shipped tauri.conf.json and capabilities: only the app's own pages
//! may call them. A page from anywhere else (a site the WebView were ever sent to, Spotify's own,
//! a local server) is refused before the command runs, so it can't start a sign-in listener,
//! read or erase the listening history or what was kept of an export, start a program, change the
//! window or install an update. Arguments of the wrong shape are refused too, with an error rather
//! than a crash.

mod common;

use common::{invoke_request, open_shipped, APP_ORIGIN};
use tauri::test::get_ipc_response;

/// Each command with the exact arguments the UI sends (`app/lib/platform.ts`, `history/sqlite.ts`,
/// `accountData/storage.ts`, `lib/keptState.ts`).
fn commands() -> Vec<(&'static str, serde_json::Value)> {
    let owner = serde_json::json!({ "owner": "me" });
    vec![
        ("app_info", serde_json::json!({})),
        ("open_devtools", serde_json::json!({})),
        (
            "oauth_listen",
            serde_json::json!({ "port": 0, "expectedState": "s" }),
        ),
        ("oauth_cancel", serde_json::json!({})),
        (
            "set_tray_tooltip",
            serde_json::json!({ "text": "Song · Artist" }),
        ),
        ("history_load", owner.clone()),
        (
            "history_apply",
            serde_json::json!({
                "owner": "me",
                "change": { "replace": true, "insert": [], "delete": [], "meta": { "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1 } }
            }),
        ),
        (
            "history_stage",
            serde_json::json!({
                "owner": "me",
                "stage": { "id": "rewrite-1", "first": true, "insert": [] }
            }),
        ),
        ("history_delete", owner.clone()),
        ("history_info", serde_json::json!({})),
        ("account_data_load", owner.clone()),
        (
            "account_data_save",
            serde_json::json!({ "owner": "me", "json": "{}" }),
        ),
        ("account_data_delete", owner),
        ("state_load", serde_json::json!({})),
        (
            "state_save",
            serde_json::json!({ "changes": { "ss.settings": "{}", "ss.demo": null } }),
        ),
        ("spotify_launch_hidden", serde_json::json!({})),
        (
            "window_set_material",
            serde_json::json!({ "material": "acrylic", "reassert": false }),
        ),
        ("update_check", serde_json::json!({})),
        ("update_download", serde_json::json!({})),
        ("update_cancel", serde_json::json!({})),
        ("update_install", serde_json::json!({})),
    ]
}

#[test]
fn no_command_answers_a_page_from_another_origin() {
    let (_app, webview) = open_shipped();

    for (cmd, args) in commands() {
        for origin in [
            "https://evil.example",
            "https://open.spotify.com",
            "http://127.0.0.1:43821",
            "http://localhost:5173",
        ] {
            let answer = get_ipc_response(&webview, invoke_request(origin, cmd, args.clone()));
            let refusal = match answer {
                Ok(body) => panic!(
                    "{origin} called {cmd}: {:?}",
                    body.deserialize::<serde_json::Value>()
                ),
                Err(err) => err.to_string(),
            };
            // Refused by Tauri's access control ("app_info not allowed. ..."), not by the
            // command for its arguments.
            assert!(
                refusal.contains(&format!("{cmd} not allowed")),
                "{origin} → {cmd}: unexpected refusal {refusal}"
            );
        }
    }

    // The app's own page still gets answers.
    let info = get_ipc_response(
        &webview,
        invoke_request(APP_ORIGIN, "app_info", serde_json::json!({})),
    )
    .expect("the app's own origin may call its commands");
    let info: serde_json::Value = info.deserialize().unwrap();
    assert_eq!(info["os"], std::env::consts::OS);
    get_ipc_response(
        &webview,
        invoke_request(APP_ORIGIN, "oauth_cancel", serde_json::json!({})),
    )
    .expect("cancelling with no sign-in running is fine");
}

/// The plugin's own commands take a proxy, headers and a target from the page. The app's take
/// nothing, and are the only way in.
#[test]
fn the_updater_answers_only_through_the_apps_own_commands() {
    let (_app, webview) = open_shipped();
    for cmd in ["check", "download", "install", "download_and_install"] {
        let cmd = format!("plugin:updater|{cmd}");
        let request = invoke_request(APP_ORIGIN, &cmd, serde_json::json!({}));
        let refusal = get_ipc_response(&webview, request).unwrap_err().to_string();
        assert!(refusal.contains("not allowed"), "{cmd}: {refusal}");
    }
}

#[test]
fn arguments_of_the_wrong_shape_are_refused() {
    let (_app, webview) = open_shipped();
    let change = serde_json::json!({ "replace": true, "insert": [], "delete": [],
        "meta": { "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1 } });
    let bad: Vec<(&str, serde_json::Value)> = vec![
        ("oauth_listen", serde_json::json!({})),
        (
            "oauth_listen",
            serde_json::json!({ "port": "43821", "expectedState": "s" }),
        ),
        (
            "oauth_listen",
            serde_json::json!({ "port": 65_536, "expectedState": "s" }),
        ),
        (
            "oauth_listen",
            serde_json::json!({ "port": 43_821, "expectedState": null }),
        ),
        ("set_tray_tooltip", serde_json::json!({})),
        ("set_tray_tooltip", serde_json::json!({ "text": 5 })),
        ("set_tray_tooltip", serde_json::json!({ "text": ["Song"] })),
        ("history_load", serde_json::json!({})),
        (
            "history_load",
            serde_json::json!({ "owner": { "id": "me" } }),
        ),
        ("history_delete", serde_json::json!({ "owner": null })),
        ("history_apply", serde_json::json!({ "owner": "me" })),
        (
            "history_apply",
            serde_json::json!({ "owner": "me", "change": {} }),
        ),
        (
            "history_apply",
            serde_json::json!({ "owner": 1, "change": change }),
        ),
        (
            "history_apply",
            serde_json::json!({ "owner": "me", "change": { "replace": true } }),
        ),
        ("history_stage", serde_json::json!({ "owner": "me" })),
        (
            "history_stage",
            serde_json::json!({ "owner": "me", "stage": { "id": "r", "first": "yes", "insert": [] } }),
        ),
        (
            "history_stage",
            serde_json::json!({ "owner": "me", "stage": { "id": 5, "first": true, "insert": [] } }),
        ),
        ("account_data_load", serde_json::json!({})),
        ("account_data_save", serde_json::json!({ "owner": "me" })),
        (
            "account_data_save",
            serde_json::json!({ "owner": "me", "json": { "version": 1 } }),
        ),
        ("account_data_delete", serde_json::json!({ "owner": 5 })),
        (
            "window_set_material",
            serde_json::json!({ "material": "glass", "reassert": false }),
        ),
        ("state_save", serde_json::json!({})),
        (
            "state_save",
            serde_json::json!({ "changes": ["ss.settings"] }),
        ),
        (
            "state_save",
            serde_json::json!({ "changes": { "ss.settings": 5 } }),
        ),
        (
            "state_save",
            serde_json::json!({ "changes": { "ss.settings": { "theme": "oled" } } }),
        ),
    ];
    for (cmd, args) in bad {
        let answer = get_ipc_response(&webview, invoke_request(APP_ORIGIN, cmd, args.clone()));
        assert!(answer.is_err(), "{cmd} accepted {args}");
    }
    // The app goes on answering.
    get_ipc_response(
        &webview,
        invoke_request(APP_ORIGIN, "app_info", serde_json::json!({})),
    )
    .expect("the app still answers");
}
