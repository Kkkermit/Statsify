//! `spotify_launch_hidden` as `launchSpotifyHidden()` in `app/lib/platform.ts` calls it.
//!
//! Nothing real is ever started: the environment the command reads points at a temp folder, where
//! the only program is a script named `spotify` that records how it was started. Where a real Spotify
//! is installed at a fixed path, the tests that could reach it skip themselves.

mod common;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use common::{app, call, TempDir, Window};
use serde_json::{json, Value};
use tauri::test::MockRuntime;
use tauri::App;

/// The environment and the working folder belong to the whole process, so one test runs at a time.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// The app in an environment of its own, where nothing is installed. Everything is put back when
/// this goes out of scope.
struct Sandbox {
    window: Window,
    _app: App<MockRuntime>,
    dir: TempDir,
    variables: Vec<(&'static str, Option<OsString>)>,
    working_folder: PathBuf,
    // Last, so that it is released last.
    _lock: MutexGuard<'static, ()>,
}

impl Sandbox {
    fn new(name: &str) -> Self {
        let lock = ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner);
        let (app, window) = app();
        let mut sandbox = Sandbox {
            window,
            _app: app,
            dir: TempDir::new(name),
            variables: Vec::new(),
            working_folder: std::env::current_dir().unwrap(),
            _lock: lock,
        };
        for (name, folder) in [
            ("PATH", "empty"),
            ("HOME", "home"),
            ("APPDATA", "appdata"),
            ("LOCALAPPDATA", "localappdata"),
        ] {
            let folder = sandbox.folder(folder);
            sandbox.set(name, folder);
        }
        sandbox
    }

    /// Create a folder in the sandbox.
    fn folder(&self, name: &str) -> PathBuf {
        let folder = self.dir.join(name);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn set(&mut self, name: &'static str, value: impl Into<OsString>) {
        if !self.variables.iter().any(|(n, _)| *n == name) {
            self.variables.push((name, std::env::var_os(name)));
        }
        std::env::set_var(name, value.into());
    }

    fn launch(&self) -> Result<Value, String> {
        call(&self.window, "spotify_launch_hidden", json!({}))
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = std::env::set_current_dir(&self.working_folder);
        for (name, value) in self.variables.drain(..) {
            match value {
                Some(value) => std::env::set_var(name, value),
                None => std::env::remove_var(name),
            }
        }
    }
}

/// Whether this machine has a real Spotify at a path the environment doesn't change.
fn has_real_spotify() -> bool {
    let fixed: &[&str] = if cfg!(target_os = "linux") {
        &[
            "/var/lib/flatpak/exports/bin/com.spotify.Client",
            "/snap/bin/spotify",
        ]
    } else if cfg!(target_os = "macos") {
        &["/Applications/Spotify.app"]
    } else {
        &[]
    };
    let found = fixed.iter().find(|p| Path::new(p).exists());
    if let Some(path) = found {
        eprintln!("skipped: a real Spotify is installed at {path}");
    }
    found.is_some()
}

#[test]
fn not_installed_is_the_exact_error_the_ui_checks_for() {
    if has_real_spotify() {
        return;
    }
    let sandbox = Sandbox::new("none");
    assert_eq!(sandbox.launch(), Err("not_installed".to_string()));
}

#[cfg(target_os = "linux")]
mod linux {
    use std::collections::HashMap;
    use std::os::unix::fs::PermissionsExt;
    use std::time::{Duration, Instant};

    use super::*;

    /// Some of the variables an AppImage's start script and GTK hook set for Statsify itself.
    const APPIMAGE_VARIABLES: [(&str, &str); 9] = [
        ("APPIMAGE", "/home/me/Statsify.AppImage"),
        ("APPDIR", "/tmp/.mount_StatsiXXXX"),
        ("GDK_BACKEND", "x11"),
        ("GTK_PATH", "/tmp/.mount_StatsiXXXX//usr/lib/gtk-3.0"),
        (
            "GIO_MODULE_DIR",
            "/tmp/.mount_StatsiXXXX//usr/lib/gio/modules",
        ),
        (
            "LD_LIBRARY_PATH",
            "/tmp/.mount_StatsiXXXX/usr/lib/:/tmp/.mount_StatsiXXXX/lib64/:",
        ),
        ("PYTHONHOME", "/tmp/.mount_StatsiXXXX/usr/"),
        (
            "GST_PLUGIN_SYSTEM_PATH",
            "/tmp/.mount_StatsiXXXX/usr/lib/gstreamer:",
        ),
        (
            "QT_PLUGIN_PATH",
            "/tmp/.mount_StatsiXXXX/usr/lib/qt5/plugins/:",
        ),
    ];

    /// Quoted for a shell script.
    fn quoted(path: &Path) -> String {
        let path = path.to_str().unwrap();
        assert!(!path.contains('\''));
        format!("'{path}'")
    }

    fn write_program(path: &Path, script: &str) {
        std::fs::write(path, script).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    impl Sandbox {
        fn record(&self) -> PathBuf {
            self.dir.join("started")
        }

        /// Put a stand-in for Spotify at `path`. It records how it was started, waits `seconds` and
        /// exits.
        fn install(&self, path: &Path, seconds: u32) {
            install_fake(path, &self.record(), seconds);
        }

        /// Put the stand-in on the PATH, as the only folder there.
        fn install_on_path(&mut self) {
            let bin = self.folder("bin");
            self.install(&bin.join("spotify"), 0);
            self.set("PATH", bin);
        }

        /// What the stand-in recorded, once it has run.
        fn started(&self) -> Started {
            let deadline = Instant::now() + Duration::from_secs(10);
            loop {
                if let Ok(record) = std::fs::read_to_string(self.record()) {
                    return Started::parse(&record);
                }
                assert!(Instant::now() < deadline, "the fake Spotify never ran");
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }

    fn install_fake(path: &Path, record: &Path, seconds: u32) {
        let record = quoted(record);
        let variables = APPIMAGE_VARIABLES.map(|(name, _)| name).join(" ");
        let script = format!(
            "#!/bin/sh\n\
             # The PATH it gets is the sandbox's, without these tools.\n\
             PATH=/usr/bin:/bin; export PATH\n\
             record={record}\n\
             i=$(readlink /proc/$$/fd/0); o=$(readlink /proc/$$/fd/1); e=$(readlink /proc/$$/fd/2)\n\
             read -r _ _ _ _ group _ < /proc/$$/stat\n\
             {{ echo \"pid=$$\"; echo \"group=$group\"; for a in \"$@\"; do echo \"arg=$a\"; done\n\
                echo \"stdin=$i\"; echo \"stdout=$o\"; echo \"stderr=$e\"\n\
                for v in {variables} XDG_DATA_DIRS; do echo \"env:$v=$(printenv $v || echo '<unset>')\"; done\n\
             }} > \"$record.tmp\"\n\
             mv \"$record.tmp\" \"$record\"\n\
             sleep {seconds}\n"
        );
        write_program(path, &script);
    }

    /// How the stand-in was started.
    #[derive(Debug, Default)]
    struct Started {
        pid: u32,
        process_group: u32,
        args: Vec<String>,
        stdio: Vec<String>,
        env: HashMap<String, String>,
    }

    impl Started {
        fn parse(record: &str) -> Self {
            let mut started = Started::default();
            for line in record.lines() {
                let (key, value) = line.split_once('=').unwrap();
                match key {
                    "pid" => started.pid = value.parse().unwrap(),
                    "group" => started.process_group = value.parse().unwrap(),
                    "arg" => started.args.push(value.into()),
                    "stdin" | "stdout" | "stderr" => started.stdio.push(line.into()),
                    _ => {
                        let name = key.strip_prefix("env:").unwrap();
                        started.env.insert(name.into(), value.into());
                    }
                }
            }
            started
        }

        /// Fails unless the process is reaped soon. A zombie keeps its /proc entry until then.
        fn assert_reaped(&self) {
            let deadline = Instant::now() + Duration::from_secs(10);
            while Path::new(&format!("/proc/{}", self.pid)).exists() {
                assert!(Instant::now() < deadline, "left behind as a zombie");
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }

    #[test]
    fn starts_spotify_from_the_path_minimized_and_reaps_it() {
        let mut sandbox = Sandbox::new("path");
        let bin = sandbox.folder("bin");
        sandbox.install(&bin.join("spotify"), 2);
        // Never picked: the working folder (an empty PATH entry) and one relative to it.
        let decoy = sandbox.dir.join("decoy-started");
        let working_folder = sandbox.folder("cwd");
        install_fake(&working_folder.join("spotify"), &decoy, 0);
        install_fake(&sandbox.folder("cwd/relbin").join("spotify"), &decoy, 0);
        std::env::set_current_dir(&working_folder).unwrap();
        let empty = sandbox.folder("empty");
        sandbox.set(
            "PATH",
            format!(":relbin:{}:{}", empty.display(), bin.display()),
        );

        let asked = Instant::now();
        assert_eq!(sandbox.launch(), Ok(json!("path")));
        let took = asked.elapsed();
        assert!(
            took < Duration::from_millis(1500),
            "the command waited for Spotify ({took:?})"
        );
        let started = sandbox.started();
        assert_eq!(started.args, ["--minimized"]);
        assert_eq!(
            started.stdio,
            ["stdin=/dev/null", "stdout=/dev/null", "stderr=/dev/null"]
        );
        started.assert_reaped();
        assert!(!decoy.exists(), "a relative or empty PATH entry was used");
    }

    #[test]
    fn starts_the_user_flatpak_from_home() {
        if has_real_spotify() {
            return;
        }
        let sandbox = Sandbox::new("flatpak");
        let exports = sandbox.folder("home/.local/share/flatpak/exports/bin");
        sandbox.install(&exports.join("com.spotify.Client"), 0);
        assert_eq!(sandbox.launch(), Ok(json!("flatpak")));
        let started = sandbox.started();
        assert_eq!(started.args, ["--minimized"]);
        started.assert_reaped();
    }

    /// Spotify's tarball unpacked into `~/bin/spotify/`, say, or a leftover without the execute bit.
    #[test]
    fn a_folder_or_plain_file_named_spotify_does_not_hide_the_real_one() {
        let mut sandbox = Sandbox::new("shadow");
        let bin = sandbox.folder("bin");
        sandbox.install(&bin.join("spotify"), 0);
        sandbox.folder("unpacked/spotify");
        let unpacked = sandbox.dir.join("unpacked");
        let plain = sandbox.folder("plain");
        std::fs::write(plain.join("spotify"), "not a program").unwrap();
        let path = std::env::join_paths([unpacked, plain, bin]).unwrap();
        sandbox.set("PATH", path);
        assert_eq!(sandbox.launch(), Ok(json!("path")));
        assert_eq!(sandbox.started().args, ["--minimized"]);
    }

    #[test]
    fn an_install_that_cannot_start_is_a_readable_message() {
        let mut sandbox = Sandbox::new("broken");
        let bin = sandbox.folder("bin");
        let script = "#!/nonexistent/statsify-test-interpreter\n";
        write_program(&bin.join("spotify"), script);
        sandbox.set("PATH", bin);
        let message = sandbox.launch().unwrap_err();
        assert!(message.starts_with("Couldn't start Spotify: "), "{message}");
    }

    #[test]
    fn spotify_gets_its_own_process_group() {
        let mut sandbox = Sandbox::new("group");
        sandbox.install_on_path();
        assert_eq!(sandbox.launch(), Ok(json!("path")));
        let stat = std::fs::read_to_string("/proc/self/stat").unwrap();
        let after_name = &stat[stat.rfind(')').unwrap() + 2..];
        let own_group: u32 = after_name.split(' ').nth(2).unwrap().parse().unwrap();
        assert_ne!(sandbox.started().process_group, own_group);
    }

    #[test]
    fn appimage_environment_does_not_leak_into_spotify() {
        let mut sandbox = Sandbox::new("appimage");
        sandbox.install_on_path();
        for (name, value) in APPIMAGE_VARIABLES {
            sandbox.set(name, value);
        }
        sandbox.set(
            "XDG_DATA_DIRS",
            "/tmp/.mount_StatsiXXXX/usr/share:/usr/local/share:/usr/share",
        );
        assert_eq!(sandbox.launch(), Ok(json!("path")));
        let started = sandbox.started();
        for (name, _) in APPIMAGE_VARIABLES {
            assert_eq!(started.env[name], "<unset>", "{name} reached Spotify");
        }
        assert_eq!(started.env["XDG_DATA_DIRS"], "/usr/local/share:/usr/share");
    }

    #[test]
    fn a_path_entry_that_is_not_unicode_does_not_hide_the_others() {
        use std::os::unix::ffi::OsStringExt;
        let mut sandbox = Sandbox::new("not-unicode");
        let bin = sandbox.folder("bin");
        sandbox.install(&bin.join("spotify"), 0);
        let odd = PathBuf::from(OsString::from_vec(b"/opt/caf\xe9/bin".to_vec()));
        sandbox.set("PATH", std::env::join_paths([odd, bin]).unwrap());
        assert_eq!(sandbox.launch(), Ok(json!("path")));
        sandbox.started();
    }

    /// A launcher script or a sandbox can take a few seconds to start the real program, so Spotify
    /// doesn't show up as running at once.
    #[test]
    fn launches_close_together_start_spotify_once() {
        let mut sandbox = Sandbox::new("together");
        let bin = sandbox.folder("bin");
        let starts = sandbox.dir.join("starts");
        let script = format!(
            "#!/bin/sh\nPATH=/usr/bin:/bin\necho start >> {}\nsleep 3\n",
            quoted(&starts)
        );
        write_program(&bin.join("spotify"), &script);
        sandbox.set("PATH", bin);
        let together: Vec<_> = (0..4)
            .map(|_| {
                let window = sandbox.window.clone();
                std::thread::spawn(move || call(&window, "spotify_launch_hidden", json!({})))
            })
            .collect();
        for request in together {
            assert_eq!(request.join().unwrap(), Ok(json!("path")));
        }
        assert_eq!(sandbox.launch(), Ok(json!("path")));
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(std::fs::read_to_string(&starts).unwrap(), "start\n");
    }
}
