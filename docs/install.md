# Install Statsify

Download the file for your system from the
[latest release](https://github.com/Kkkermit/Statsify/releases/latest), or from
[Statsify's website](https://kkkermit.github.io/Statsify/#download), which picks it for you. Then
[connect it to Spotify](spotify-setup.md).

## What you need

| To...                   | You need                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Look around             | Nothing. Choose **Explore the demo**, which uses made-up data.                                                       |
| See your own stats      | A free Spotify **Client ID**, [made once in about two minutes](spotify-setup.md). Whoever makes it needs Premium.    |
| Control playback        | Spotify Premium, and the Spotify app on the computer, phone or speaker that plays the music. Statsify is the remote. |
| See your lifetime stats | Your [Spotify data export](importing.md). It's free. The last year takes about 5 days to arrive, the rest about 30.  |

If you don't have Premium, someone who does can make the Client ID and add your account to it. You
then get everything except playback control: stats, library, lyrics and 30-second previews.

## Which file

| System                              | File                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Windows** 10 and 11               | `Statsify_<version>_x64-setup.exe`: installs for you only, no admin needed (or the `.msi`, or the portable `.exe`)   |
| **macOS** (Apple silicon and Intel) | `Statsify_<version>_universal.dmg`                                                                                   |
| **Linux**                           | `Statsify_<version>_amd64.deb` (Debian, Ubuntu, Mint...) or `Statsify_<version>_amd64.AppImage` (most distributions) |

The installers aren't code-signed yet, so Windows and macOS can't verify who made them and ask you to
confirm the first time. The steps below say what to choose.

## Windows

1. Open the `-setup.exe` you downloaded.
2. SmartScreen says "Windows protected your PC". Choose **More info → Run anyway**.
3. Open Statsify from the Start menu.

The portable `.exe` runs without installing. It needs Microsoft Edge WebView2, which Windows 11
includes. The installers add it on Windows 10 if it's missing.

## macOS

1. Open the `.dmg` and drag Statsify to Applications.
2. Open Statsify once. macOS says it can't check the app: choose **Done**.
3. Open **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**. On macOS 14
   and earlier, Control-click the app → **Open** also works.

If macOS says Statsify "is damaged and can't be opened", it means the app isn't signed, not that it's
damaged. Run this in Terminal, then open it:

```bash
xattr -dr com.apple.quarantine /Applications/Statsify.app
```

## Linux

On Debian, Ubuntu, Mint and similar, install the package from the folder you saved it in:

```bash
sudo apt install ./Statsify_*_amd64.deb
```

On other distributions, make the AppImage executable and run it:

```bash
chmod +x Statsify_*.AppImage
./Statsify_*.AppImage
```

The tray icon needs a desktop with AppIndicator support. On GNOME, that's the
_AppIndicator and KStatusNotifierItem Support_ extension.

## Checking a download

`SHA256SUMS.txt` in each release lists every file's SHA-256 checksum. Work out your file's checksum
and compare the two:

- **Windows,** in PowerShell: `Get-FileHash <file>`
- **macOS:** `shasum -a 256 <file>`
- **Linux:** `sha256sum <file>`

## Updating

Statsify tells you when a new version is out: once in a message, and with an **Update to** button at the
top of the window. Select it to see what's new, then choose **Update and restart**. It downloads while
you go on using Statsify, which then closes and opens again as the new version. Your history, settings
and sign-in are kept.

- **Nothing happens without you.** Statsify only asks GitHub whether there's a new version. It never
  downloads or installs one until you choose to.
- **Not now?** Leave the button, or choose **Skip this version** to hear only about the one after it.
- **Look yourself:** **Settings → Data & about → Updates**. **Check for updates** there turns the
  checking off.
- **It's checked first.** An update is installed only if it was signed with the key of Statsify's maker
  and is the version it says it is.

Some copies can't replace themselves, and get a **Download** button instead: the portable `.exe`, the
`.deb`, and the versions before this was added (1.5.0 and older, which don't tell you either). On a Mac,
Statsify has to be in Applications, not still on its disk image.

### By hand

Download the new version and install it over the old one. On Windows, if the old version's uninstaller
asks, leave **Delete the application data** unticked: ticked, it erases your history and settings too.

[What's new](https://kkkermit.github.io/Statsify/#changelog) lists the changes in each version.

## Uninstalling

Remove Statsify like any other app. Your history and settings stay on your computer unless you delete
them:

- **Windows:** the uninstaller of the `-setup.exe` offers to ("Delete the application data").
- **macOS, Linux and the `.msi`:** delete the data folder yourself
  ([where it is](DATABASE.md#where-it-is)).

To erase them from Statsify itself before you uninstall it, see
[Deleting your data](privacy.md#deleting-your-data).

## The web version

Each release also has `Statsify_<version>_web.zip`, to host on your own server. See
[Production web build](DEVELOPMENT.md#production-web-build). It keeps your history in the browser, and
can't start Spotify for you.

## The latest changes, before a release

Builds of `main` are under
[Actions → Desktop app](https://github.com/Kkkermit/Statsify/actions/workflows/desktop.yml) for 14
days. Open a run and download `statsify-Windows`, `statsify-macOS` or `statsify-Linux`. You need to be
signed in to GitHub.

To build Statsify yourself, see [Development](DEVELOPMENT.md).
