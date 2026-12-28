//! Start the Spotify app hidden. Statsify is a remote control: music plays in the Spotify app, so the
//! UI asks for it when Play is pressed and no Spotify device is online.
//!
//! - Windows: the spotify.com installer or the Microsoft Store app, with `--minimized` (the flag
//!   Spotify's own "open at login, minimised" option uses).
//! - macOS: `open -g -j -a Spotify` (in the background, hidden).
//! - Linux: `spotify` on the PATH, the Flatpak or the Snap.
//!
//! Nothing from the UI reaches the command line: the programs and arguments are fixed here.

#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::lock::lock;

/// How to start Spotify on this machine.
#[derive(Debug, Clone, PartialEq, Eq)]
struct LaunchPlan {
    program: PathBuf,
    args: Vec<&'static str>,
    /// Which install was found, for the UI.
    via: &'static str,
}

impl LaunchPlan {
    fn minimized(program: PathBuf, via: &'static str) -> Self {
        LaunchPlan {
            program,
            args: vec!["--minimized"],
            via,
        }
    }
}

type Env<'a> = &'a dyn Fn(&str) -> Option<String>;
type Exists<'a> = &'a dyn Fn(&Path) -> bool;

/// How to start Spotify hidden on `os`, or None if it isn't installed. The environment and the file
/// checks are passed in, so every system's rules can be tested on any of them.
fn plan(os: &str, env: Env, exists: Exists) -> Option<LaunchPlan> {
    match os {
        "windows" => plan_windows(env, exists),
        "macos" => plan_macos(env, exists),
        "linux" => plan_linux(env, exists),
        _ => None,
    }
}

/// A folder named by an environment variable. A relative one would lead to a program in Statsify's
/// working folder, so it is ignored. `Path::is_absolute` goes by the host's rules, not by `os`'s.
fn folder(env: Env, name: &str, is_absolute: fn(&str) -> bool) -> Option<PathBuf> {
    env(name).filter(|v| is_absolute(v)).map(PathBuf::from)
}

fn is_absolute_on_windows(path: &str) -> bool {
    match path.as_bytes() {
        [b'\\', b'\\', ..] => true,
        [drive, b':', b'\\' | b'/', ..] => drive.is_ascii_alphabetic(),
        _ => false,
    }
}

fn is_absolute_on_unix(path: &str) -> bool {
    path.starts_with('/')
}

fn plan_windows(env: Env, exists: Exists) -> Option<LaunchPlan> {
    let installer = folder(env, "APPDATA", is_absolute_on_windows)
        .map(|dir| dir.join("Spotify").join("Spotify.exe"));
    if let Some(program) = installer.filter(|p| exists(p)) {
        return Some(LaunchPlan::minimized(program, "installer"));
    }
    let apps = folder(env, "LOCALAPPDATA", is_absolute_on_windows)?
        .join("Microsoft")
        .join("WindowsApps");
    // The Store app's alias, then its per-package one, which keeps working when the user turns the
    // first off in Settings.
    let package = apps.join("SpotifyAB.SpotifyMusic_zpdnekdrzrea0");
    [apps.join("Spotify.exe"), package.join("Spotify.exe")]
        .into_iter()
        .find(|p| exists(p))
        .map(|program| LaunchPlan::minimized(program, "store"))
}

fn plan_macos(env: Env, exists: Exists) -> Option<LaunchPlan> {
    let user = folder(env, "HOME", is_absolute_on_unix)
        .map(|home| home.join("Applications").join("Spotify.app"));
    let installed =
        exists(Path::new("/Applications/Spotify.app")) || user.as_deref().is_some_and(exists);
    installed.then(|| LaunchPlan {
        program: PathBuf::from("/usr/bin/open"),
        args: vec!["-g", "-j", "-a", "Spotify"],
        via: "app",
    })
}

fn plan_linux(env: Env, exists: Exists) -> Option<LaunchPlan> {
    let path = env("PATH").unwrap_or_default();
    let on_path = path
        .split(':')
        .filter(|dir| is_absolute_on_unix(dir))
        .map(|dir| Path::new(dir).join("spotify"))
        .find(|p| exists(p));
    if let Some(program) = on_path {
        return Some(LaunchPlan::minimized(program, "path"));
    }
    let user_flatpak = folder(env, "HOME", is_absolute_on_unix)
        .map(|home| home.join(".local/share/flatpak/exports/bin/com.spotify.Client"));
    let flatpak = [PathBuf::from(
        "/var/lib/flatpak/exports/bin/com.spotify.Client",
    )]
    .into_iter()
    .chain(user_flatpak)
    .find(|p| exists(p));
    if let Some(program) = flatpak {
        return Some(LaunchPlan::minimized(program, "flatpak"));
    }
    let snap = PathBuf::from("/snap/bin/spotify");
    exists(&snap).then(|| LaunchPlan::minimized(snap, "snap"))
}

/// Start the plan's program, which keeps running if Statsify closes.
fn spawn(plan: &LaunchPlan) -> std::io::Result<()> {
    let mut cmd = Command::new(&plan.program);
    cmd.args(&plan.args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    // Windows keeps a program's working folder in use for as long as it runs, and Statsify's could
    // be its own install folder.
    if let Some(dir) = plan.program.parent() {
        cmd.current_dir(dir);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Its own process group, or Ctrl+C in the terminal Statsify was started from ends it too.
        cmd.process_group(0);
    }
    #[cfg(target_os = "linux")]
    strip_appimage_env(&mut cmd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        cmd.creation_flags(0x0000_0008 | 0x0000_0200);
    }
    let mut child = cmd.spawn()?;
    if plan.program == Path::new("/usr/bin/open") {
        // `open` returns as soon as it has asked Spotify to start, so a failure can be reported.
        let status = child.wait()?;
        if !status.success() {
            return Err(std::io::Error::other(format!("open exited with {status}")));
        }
        return Ok(());
    }
    // Reap it when it exits, or it stays behind as a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Whether Spotify is running, even if it is signed out or still starting. Starting it again can
/// bring its window to the front, and `open -j` would hide a window the user is looking at.
#[cfg(target_os = "linux")]
fn spotify_running() -> bool {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return false;
    };
    // Compare the program, not the process name: a script called `spotify` runs as its shell. Only
    // this user's processes can be read.
    entries.flatten().any(|e| {
        e.file_name()
            .to_str()
            .is_some_and(|n| n.bytes().all(|b| b.is_ascii_digit()))
            && std::fs::read_link(e.path().join("exe"))
                .is_ok_and(|exe| exe.file_name().is_some_and(|f| f == "spotify"))
    })
}

#[cfg(target_os = "macos")]
fn spotify_running() -> bool {
    Command::new("/usr/bin/pgrep")
        .args(["-xq", "Spotify"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

#[cfg(windows)]
fn spotify_running() -> bool {
    use std::os::windows::process::CommandExt;
    // Without it, a console window flashes.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // A relative value would run a tasklist.exe from the working folder.
    let root = std::env::var("SystemRoot")
        .ok()
        .filter(|r| Path::new(r).is_absolute())
        .unwrap_or_else(|| r"C:\Windows".into());
    Command::new(Path::new(&root).join("System32").join("tasklist.exe"))
        .args(["/FI", "IMAGENAME eq Spotify.exe", "/NH", "/FO", "CSV"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .is_ok_and(|o| {
            String::from_utf8_lossy(&o.stdout)
                .to_ascii_lowercase()
                .contains("\"spotify.exe\"")
        })
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn spotify_running() -> bool {
    false
}

/// Remove what the AppImage's GTK hook sets for Statsify's own bundled GTK, or Spotify would load
/// modules from the AppImage. List variables lose only their entries inside it.
#[cfg(target_os = "linux")]
fn strip_appimage_env(cmd: &mut Command) {
    let Some(appdir) =
        std::env::var_os("APPDIR").filter(|_| std::env::var_os("APPIMAGE").is_some())
    else {
        return;
    };
    for name in [
        "APPDIR",
        "APPIMAGE",
        "ARGV0",
        "OWD",
        "GDK_BACKEND",
        "GTK_THEME",
        "GTK_DATA_PREFIX",
        "GTK_EXE_PREFIX",
        "GTK_PATH",
        "GTK_IM_MODULE_FILE",
        "GDK_PIXBUF_MODULE_FILE",
        "GIO_EXTRA_MODULES",
        "GSETTINGS_SCHEMA_DIR",
        "GI_TYPELIB_PATH",
    ] {
        cmd.env_remove(name);
    }
    let appdir = PathBuf::from(appdir);
    for name in ["PATH", "XDG_DATA_DIRS", "LD_LIBRARY_PATH"] {
        if let Some(value) = std::env::var_os(name) {
            let kept: Vec<PathBuf> = std::env::split_paths(&value)
                .filter(|p| !p.starts_with(&appdir))
                .collect();
            match std::env::join_paths(kept) {
                Ok(v) if !v.is_empty() => cmd.env(name, v),
                _ => cmd.env_remove(name),
            };
        }
    }
}

/// On Linux only an executable file counts, as for a shell searching the PATH. On macOS Spotify.app
/// is a folder, and on Windows the Microsoft Store's aliases are links only `exists` sees.
fn is_installed(p: &Path) -> bool {
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(target_os = "linux"))]
    p.exists()
}

/// Start Spotify hidden. Answers with the install that was started, or "running"; fails with
/// "not_installed" or a sentence for the UI.
#[tauri::command]
pub async fn spotify_launch_hidden() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(launch_hidden)
        .await
        .map_err(|e| format!("Couldn't start Spotify: {e}"))?
}

/// The installs Statsify started lately, and when. Behind a launcher script or a sandbox, Spotify
/// takes a few seconds to show up as running.
static STARTED: Mutex<Vec<(PathBuf, Instant)>> = Mutex::new(Vec::new());
/// How long an install that was started counts as starting.
const STARTING: Duration = Duration::from_secs(10);

fn launch_hidden() -> Result<String, String> {
    // Held to the end, or requests arriving together would each find Spotify not running.
    let mut started = lock(&STARTED);
    if spotify_running() {
        return Ok("running".into());
    }
    // Lossy, so that one folder named in another encoding doesn't hide the rest of the PATH.
    let env = |name: &str| std::env::var_os(name).map(|v| v.to_string_lossy().into_owned());
    let plan = plan(std::env::consts::OS, &env, &is_installed).ok_or("not_installed")?;
    started.retain(|(_, at)| at.elapsed() < STARTING);
    if started.iter().any(|(program, _)| *program == plan.program) {
        return Ok(plan.via.into());
    }
    spawn(&plan).map_err(|e| format!("Couldn't start Spotify: {e}"))?;
    started.push((plan.program.clone(), Instant::now()));
    Ok(plan.via.into())
}
