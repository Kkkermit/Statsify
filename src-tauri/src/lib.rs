//! The desktop shell: the UI is the web app in the system's WebView, and this crate does what a page
//! can't.

pub mod account_data;
pub mod app_state;
pub mod history;
mod lock;
mod oauth;
mod spotify_app;
#[cfg(test)]
#[path = "../tests/common/temp_dir.rs"]
mod temp_dir;
mod tray;
mod updates;
mod whole_file;
pub mod window_material;

use tauri::{Manager, Runtime};
use tauri_plugin_window_state::StateFlags;

pub(crate) fn show_main_window<R: Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[derive(serde::Serialize)]
struct AppInfo {
    version: String,
    os: &'static str,
    arch: &'static str,
}

#[tauri::command]
fn app_info<R: Runtime>(app: tauri::AppHandle<R>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

#[tauri::command]
fn open_devtools<R: Runtime>(window: tauri::WebviewWindow<R>) {
    window.open_devtools();
}

/// Every command the UI can call, with the state and plugin they use. The IPC tests build their app with it too.
pub fn with_commands<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(oauth::OAuthState::default())
        .manage(history::HistoryDb::new())
        .manage(app_state::AppState::new())
        .manage(window_material::MaterialState::default())
        .manage(updates::Updates::default())
        .invoke_handler(tauri::generate_handler![
            app_info,
            open_devtools,
            oauth::oauth_listen,
            oauth::oauth_cancel,
            tray::set_tray_tooltip,
            history::history_load,
            history::history_apply,
            history::history_stage,
            history::history_delete,
            history::history_info,
            account_data::account_data_load,
            account_data::account_data_save,
            account_data::account_data_delete,
            app_state::state_load,
            app_state::state_save,
            spotify_app::spotify_launch_hidden,
            window_material::window_set_material,
            updates::update_check,
            updates::update_download,
            updates::update_cancel,
            updates::update_install,
        ])
}

/// What the window-state plugin saves and restores. Decorations come from the config alone: Mac
/// installs from before the native frame saved `decorated: false`, which would remove it.
fn window_state_flags() -> StateFlags {
    StateFlags::all().difference(StateFlags::DECORATIONS)
}

pub fn run() {
    let builder = tauri::Builder::default()
        // Must be registered first so a second launch focuses the running app instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_state_flags())
                .build(),
        )
        .plugin(tauri_plugin_opener::init());
    with_commands(builder)
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.state::<history::HistoryDb>()
                .set_path(dir.join(history::FILE_NAME));
            // Local, not roaming: on Windows the roaming folder can follow the user to another PC,
            // and two PCs sharing one sign-in's tokens would sign each other out.
            app.state::<app_state::AppState>()
                .set_path(app.path().app_local_data_dir()?.join(app_state::FILE_NAME));
            tray::create(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Statsify")
        .run(|app, event| {
            // A click on the Dock icon brings the hidden window back.
            #[cfg(target_os = "macos")]
            {
                if let tauri::RunEvent::Reopen {
                    has_visible_windows: false,
                    ..
                } = event
                {
                    show_main_window(app);
                }
            }
            if let tauri::RunEvent::Exit = event {
                // Elsewhere there's nothing to wait for: macOS swaps the app in at once, and on Windows
                // the installer replaces it once the app has gone.
                if cfg!(target_os = "linux") {
                    app.state::<updates::Updates>().finish_replacing();
                }
                app.state::<history::HistoryDb>().close();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_state_keeps_everything_but_the_frame() {
        let flags = window_state_flags();
        assert!(!flags.contains(StateFlags::DECORATIONS));
        for kept in [
            StateFlags::SIZE,
            StateFlags::POSITION,
            StateFlags::MAXIMIZED,
            StateFlags::VISIBLE,
            StateFlags::FULLSCREEN,
        ] {
            assert!(flags.contains(kept), "{kept:?} is still restored");
        }
        assert_eq!(
            (flags | StateFlags::DECORATIONS).bits(),
            StateFlags::all().bits()
        );
    }
}
