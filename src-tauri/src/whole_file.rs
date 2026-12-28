//! Replacing a file so that there is a whole one at its path at every moment, whatever ends the app
//! or the computer meanwhile: the old one until the new one is complete and on disk.

use std::fs::{File, OpenOptions};
use std::io::{Result, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Where the new file is written first: beside the old one, because a rename can't leave the disk.
fn new_copy(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".tmp");
    name.into()
}

/// Write `bytes` to a new file and rename it over `path`. `mode` is who may use the file on macOS and
/// Linux (Windows goes by its folder).
pub(crate) fn replace(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    let tmp = new_copy(path);
    let file = create(&tmp, mode)?;
    if let Err(err) = fill(&file, bytes, mode) {
        // On a full disk, a half-written copy would take more of the room that is left.
        drop(file);
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    drop(file);
    // Windows refuses to replace a file while another program (an antivirus, a backup) reads it.
    let mut attempt = 0;
    while let Err(err) = std::fs::rename(&tmp, path) {
        attempt += 1;
        if attempt == 5 {
            let _ = std::fs::remove_file(&tmp);
            return Err(err);
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    // The rename is on disk only once the folder is (NTFS journals it).
    #[cfg(unix)]
    if let Some(dir) = path.parent().and_then(|dir| File::open(dir).ok()) {
        let _ = dir.sync_all();
    }
    Ok(())
}

#[cfg_attr(not(unix), allow(unused_variables))]
fn create(path: &Path, mode: u32) -> Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(mode);
    }
    options.open(path)
}

#[cfg_attr(not(unix), allow(unused_variables))]
fn fill(mut file: &File, bytes: &[u8], mode: u32) -> Result<()> {
    file.write_all(bytes)?;
    // The user's umask, or a copy left by an app that was ended, can have made it another.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(mode))?;
    }
    file.sync_all()
}
