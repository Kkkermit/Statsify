//! Which program `plan` picks for an environment and a set of files, and the check for a running
//! Spotify. Starting it is tested in `tests/spotify_launch_ipc.rs`.
//!
//! `plan` joins paths with the host's separator, so the Linux PATH cases hold only on Unix.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use super::*;
#[cfg(target_os = "linux")]
use crate::temp_dir::TempDir;

fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
    let map: HashMap<String, String> = pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    move |k: &str| map.get(k).cloned()
}

fn files<P: AsRef<Path>>(paths: &[P]) -> impl Fn(&Path) -> bool {
    let set: HashSet<PathBuf> = paths.iter().map(|p| p.as_ref().to_path_buf()).collect();
    move |p: &Path| set.contains(p)
}

/// Every path `plan` asks about, in order, when the `present` ones exist.
fn asked_about(os: &str, env: &dyn Fn(&str) -> Option<String>, present: &[&str]) -> Vec<PathBuf> {
    let asked = RefCell::new(Vec::new());
    let present = files(present);
    let _ = plan(os, env, &|p: &Path| {
        asked.borrow_mut().push(p.to_path_buf());
        present(p)
    });
    asked.into_inner()
}

const SYSTEM_FLATPAK: &str = "/var/lib/flatpak/exports/bin/com.spotify.Client";
const USER_FLATPAK: &str = "/home/me/.local/share/flatpak/exports/bin/com.spotify.Client";
const SNAP: &str = "/snap/bin/spotify";

fn win_installer(appdata: &str) -> PathBuf {
    Path::new(appdata).join("Spotify").join("Spotify.exe")
}

fn win_store(localappdata: &str) -> PathBuf {
    Path::new(localappdata)
        .join("Microsoft")
        .join("WindowsApps")
        .join("Spotify.exe")
}

#[test]
fn windows_paths_with_spaces_are_kept_whole() {
    let appdata = r"C:\Users\John Smith\AppData\Roaming";
    let local = r"C:\Users\John Smith\AppData\Local";
    let env = env_of(&[("APPDATA", appdata), ("LOCALAPPDATA", local)]);
    let p = plan("windows", &env, &files(&[win_installer(appdata)])).unwrap();
    assert_eq!(
        p,
        LaunchPlan {
            program: win_installer(appdata),
            args: vec!["--minimized"],
            via: "installer",
        }
    );
    assert!(p.program.to_str().unwrap().contains("John Smith"));
    let p = plan("windows", &env, &files(&[win_store(local)])).unwrap();
    assert_eq!((p.program, p.via), (win_store(local), "store"));
}

#[test]
fn windows_with_both_installs_prefers_the_installer() {
    let env = env_of(&[("APPDATA", r"C:\A"), ("LOCALAPPDATA", r"C:\L")]);
    let both = files(&[win_installer(r"C:\A"), win_store(r"C:\L")]);
    assert_eq!(plan("windows", &env, &both).unwrap().via, "installer");
    assert_eq!(plan("windows", &env, &|_| true).unwrap().via, "installer");
}

#[test]
fn windows_empty_or_blank_variables_are_ignored() {
    for blank in ["", " ", "\t", "  \n"] {
        let env = env_of(&[("APPDATA", blank), ("LOCALAPPDATA", r"C:\L")]);
        // Not the relative path "Spotify\Spotify.exe".
        let p = plan("windows", &env, &|_| true).unwrap();
        assert_eq!(
            (p.program, p.via),
            (win_store(r"C:\L"), "store"),
            "APPDATA={blank:?}"
        );

        let env = env_of(&[("APPDATA", blank), ("LOCALAPPDATA", blank)]);
        assert_eq!(plan("windows", &env, &|_| true), None, "both {blank:?}");
    }
    assert_eq!(plan("windows", &env_of(&[]), &|_| true), None);
}

#[test]
fn windows_looks_for_the_installer_then_the_store_aliases() {
    let env = env_of(&[("APPDATA", r"C:\A"), ("LOCALAPPDATA", r"C:\L")]);
    let package = PathBuf::from(r"C:\L")
        .join("Microsoft")
        .join("WindowsApps")
        .join("SpotifyAB.SpotifyMusic_zpdnekdrzrea0")
        .join("Spotify.exe");
    assert_eq!(
        asked_about("windows", &env, &[]),
        vec![win_installer(r"C:\A"), win_store(r"C:\L"), package.clone()]
    );
    assert_eq!(plan("windows", &env, &|_| false), None);
    let p = plan("windows", &env, &|q: &Path| q == package).unwrap();
    assert_eq!((p.program, p.via), (package, "store"));
    let installer = win_installer(r"C:\A");
    assert_eq!(
        asked_about("windows", &env, &[installer.to_str().unwrap()]),
        vec![installer.clone()]
    );
}

#[test]
fn macos_finds_the_app_in_either_applications_folder() {
    let open = |p: Option<LaunchPlan>| p.map(|p| (p.program, p.args, p.via));
    let expected = Some((
        PathBuf::from("/usr/bin/open"),
        vec!["-g", "-j", "-a", "Spotify"],
        "app",
    ));
    let home = env_of(&[("HOME", "/Users/me")]);
    assert_eq!(
        open(plan(
            "macos",
            &home,
            &files(&["/Users/me/Applications/Spotify.app"])
        )),
        expected
    );
    for env in [
        env_of(&[("HOME", "/Users/me")]),
        env_of(&[]),
        env_of(&[("HOME", " ")]),
    ] {
        assert_eq!(
            open(plan("macos", &env, &files(&["/Applications/Spotify.app"]))),
            expected
        );
    }
    for env in [
        env_of(&[]),
        env_of(&[("HOME", "")]),
        env_of(&[("HOME", "  ")]),
    ] {
        assert_eq!(
            plan(
                "macos",
                &env,
                &files(&["/Users/me/Applications/Spotify.app"])
            ),
            None
        );
    }
}

#[test]
fn macos_looks_in_the_system_applications_then_the_users() {
    let env = env_of(&[("HOME", "/Users/me")]);
    assert_eq!(
        asked_about("macos", &env, &[]),
        vec![
            PathBuf::from("/Applications/Spotify.app"),
            PathBuf::from("/Users/me/Applications/Spotify.app")
        ]
    );
    assert_eq!(plan("macos", &env, &|_| false), None);
    assert_eq!(
        asked_about("macos", &env, &["/Applications/Spotify.app"]),
        vec![PathBuf::from("/Applications/Spotify.app")]
    );
}

#[cfg(unix)]
#[test]
fn linux_empty_and_relative_path_entries_are_never_used() {
    // To a shell, an empty entry means the working folder.
    let decoys = [
        "spotify",
        "bin/spotify",
        "./bin/spotify",
        "~/bin/spotify",
        " /spotify",
    ];
    for path in [
        "",
        ":",
        "::",
        "bin",
        "./bin",
        "~/bin",
        " ",
        ":bin:./bin:~/bin:",
    ] {
        let env = env_of(&[("PATH", path)]);
        assert_eq!(plan("linux", &env, &files(&decoys)), None, "PATH={path:?}");
    }
    let env = env_of(&[("PATH", "::bin:/usr/bin:")]);
    let p = plan(
        "linux",
        &env,
        &files(&["spotify", "bin/spotify", "/usr/bin/spotify"]),
    )
    .unwrap();
    assert_eq!(
        (p.program, p.via),
        (PathBuf::from("/usr/bin/spotify"), "path")
    );
}

#[cfg(unix)]
#[test]
fn linux_looks_only_in_absolute_folders() {
    let env = env_of(&[("PATH", ":bin:/usr/bin"), ("HOME", "/home/me")]);
    assert_eq!(
        asked_about("linux", &env, &[]),
        vec![
            PathBuf::from("/usr/bin/spotify"),
            PathBuf::from(SYSTEM_FLATPAK),
            PathBuf::from(USER_FLATPAK),
            PathBuf::from(SNAP),
        ]
    );
}

#[cfg(unix)]
#[test]
fn linux_quoted_path_entries_are_literal() {
    // As for a shell, `"/usr/bin"` is a relative folder whose name starts with a quote.
    let env = env_of(&[("PATH", "\"/usr/bin\"")]);
    assert_eq!(
        plan(
            "linux",
            &env,
            &files(&["\"/usr/bin\"/spotify", "/usr/bin/spotify"])
        ),
        None
    );
    let env = env_of(&[("PATH", "/opt/my \"apps\"/bin")]);
    let p = plan("linux", &env, &files(&["/opt/my \"apps\"/bin/spotify"])).unwrap();
    assert_eq!(p.program, PathBuf::from("/opt/my \"apps\"/bin/spotify"));
}

#[cfg(unix)]
#[test]
fn linux_keeps_absolute_entries_as_given() {
    let env = env_of(&[("PATH", "/opt/spotify/../../usr/bin")]);
    let candidate = "/opt/spotify/../../usr/bin/spotify";
    let p = plan("linux", &env, &files(&[candidate])).unwrap();
    assert_eq!(p.program, PathBuf::from(candidate));
    let env = env_of(&[("PATH", "/usr/bin/")]);
    let p = plan("linux", &env, &files(&["/usr/bin/spotify"])).unwrap();
    assert_eq!(p.program, PathBuf::from("/usr/bin/spotify"));
}

#[cfg(unix)]
#[test]
fn linux_first_path_match_wins_like_a_shell() {
    let env = env_of(&[("PATH", "/home/me/.local/bin:/usr/bin")]);
    let p = plan(
        "linux",
        &env,
        &files(&["/home/me/.local/bin/spotify", "/usr/bin/spotify"]),
    )
    .unwrap();
    assert_eq!(p.program, PathBuf::from("/home/me/.local/bin/spotify"));
}

#[cfg(unix)]
#[test]
fn linux_path_beats_flatpak_beats_snap() {
    let env = env_of(&[("PATH", "/usr/bin"), ("HOME", "/home/me")]);
    let all = ["/usr/bin/spotify", SYSTEM_FLATPAK, USER_FLATPAK, SNAP];
    assert_eq!(plan("linux", &env, &files(&all)).unwrap().via, "path");
    let p = plan("linux", &env, &files(&all[1..])).unwrap();
    assert_eq!(
        (p.program, p.via),
        (PathBuf::from(SYSTEM_FLATPAK), "flatpak")
    );
    let p = plan("linux", &env, &files(&[USER_FLATPAK, SNAP])).unwrap();
    assert_eq!((p.program, p.via), (PathBuf::from(USER_FLATPAK), "flatpak"));
    let p = plan("linux", &env, &files(&[SNAP])).unwrap();
    assert_eq!(
        (p.program, p.args, p.via),
        (PathBuf::from(SNAP), vec!["--minimized"], "snap")
    );
}

#[test]
fn linux_system_and_user_flatpak() {
    assert_eq!(
        plan("linux", &env_of(&[]), &files(&[SYSTEM_FLATPAK]))
            .unwrap()
            .program,
        PathBuf::from(SYSTEM_FLATPAK)
    );
    for env in [
        env_of(&[]),
        env_of(&[("HOME", "")]),
        env_of(&[("HOME", "   ")]),
    ] {
        assert_eq!(plan("linux", &env, &files(&[USER_FLATPAK])), None);
    }
    let env = env_of(&[("HOME", "/home/me")]);
    assert_eq!(
        plan("linux", &env, &files(&[USER_FLATPAK, SYSTEM_FLATPAK]))
            .unwrap()
            .program,
        PathBuf::from(SYSTEM_FLATPAK)
    );
    let p = plan("linux", &env, &files(&[USER_FLATPAK])).unwrap();
    assert_eq!(
        (p.program, p.args),
        (PathBuf::from(USER_FLATPAK), vec!["--minimized"])
    );
}

#[test]
fn base_folders_from_the_environment_must_be_absolute() {
    let home = env_of(&[("HOME", "me")]);
    let user_flatpak = Path::new("me").join(".local/share/flatpak/exports/bin/com.spotify.Client");
    assert_eq!(plan("linux", &home, &files(&[user_flatpak])), None);
    let win = env_of(&[("APPDATA", "Roaming"), ("LOCALAPPDATA", "Local")]);
    assert_eq!(plan("windows", &win, &|_| true), None);
}

#[test]
fn other_systems_get_no_plan() {
    let env = env_of(&[
        ("PATH", "/usr/bin"),
        ("HOME", "/home/me"),
        ("APPDATA", r"C:\A"),
    ]);
    for os in [
        "", "freebsd", "openbsd", "android", "ios", "Windows", "Linux", "darwin",
    ] {
        assert_eq!(plan(os, &env, &|_| true), None, "{os}");
        assert!(asked_about(os, &env, &[]).is_empty(), "{os}");
    }
}

#[test]
fn arguments_are_fixed_whatever_the_environment() {
    // Absolute, so they are used as folders, and full of shell syntax and flags.
    let unix = "/x; rm -rf / #`id` $(id) --remote-debugging-port=9222";
    let windows = r#"C:\x" & calc & " --remote-debugging-port=9222 %COMSPEC%"#;
    for os in ["windows", "macos", "linux"] {
        let nasty = if os == "windows" { windows } else { unix };
        let env = env_of(&[
            ("PATH", nasty),
            ("HOME", nasty),
            ("APPDATA", nasty),
            ("LOCALAPPDATA", nasty),
        ]);
        let p = plan(os, &env, &|_| true).unwrap();
        let (program, args) = match os {
            "windows" => (win_installer(nasty), vec!["--minimized"]),
            "macos" => (
                PathBuf::from("/usr/bin/open"),
                vec!["-g", "-j", "-a", "Spotify"],
            ),
            _ => (Path::new(nasty).join("spotify"), vec!["--minimized"]),
        };
        assert_eq!((p.program, p.args), (program, args), "{os}");
    }
}

#[cfg(target_os = "linux")]
#[test]
fn a_program_called_spotify_counts_as_running_but_a_script_does_not() {
    use std::os::unix::fs::PermissionsExt;
    let dir = TempDir::new("running");
    // The program is this test binary, copied as `spotify` and running `sleep_helper`. A copy of a
    // system tool wouldn't do: some coreutils pick their tool by the file name.
    let fake = dir.join("spotify");
    std::fs::copy(std::env::current_exe().unwrap(), &fake).unwrap();
    assert!(
        !spotify_running(),
        "no real Spotify should be running during tests"
    );
    let mut child = Command::new(&fake)
        .args([
            "--exact",
            "spotify_app::tests::sleep_helper",
            "--test-threads=1",
        ])
        .env("SS_SLEEP_HELPER", "1")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let seen = (0..100).any(|_| {
        std::thread::sleep(Duration::from_millis(20));
        spotify_running()
    });
    child.kill().unwrap();
    child.wait().unwrap();
    assert!(seen, "a program named spotify is seen");

    let script = dir.join("script").join("spotify");
    std::fs::create_dir_all(script.parent().unwrap()).unwrap();
    std::fs::write(&script, "#!/bin/sh\nsleep 5\n").unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let mut child = Command::new(&script).spawn().unwrap();
    std::thread::sleep(Duration::from_millis(200));
    let fooled = spotify_running();
    child.kill().unwrap();
    child.wait().unwrap();
    assert!(!fooled, "a script named spotify isn't");
}

/// Not a test: keeps the copy of this binary that the test above starts alive for a while.
#[test]
fn sleep_helper() {
    if std::env::var_os("SS_SLEEP_HELPER").is_some() {
        std::thread::sleep(Duration::from_secs(10));
    }
}
