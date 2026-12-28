<p align="center">
  <img src="public/logo.svg" alt="" width="112" height="112" />
</p>

<h1 align="center">Statsify</h1>

<p align="center">
  Your Spotify, by the numbers. A free, open-source app for Windows, macOS and Linux that shows your
  listening stats, from this month's top songs to everything you've ever played, and controls the
  music. There's no server and no tracking: your listening history stays on your computer.
</p>

<p align="center">
  <a href="https://github.com/Kkkermit/Statsify/releases/latest"><b>Download</b></a> ·
  <a href="https://kkkermit.github.io/Statsify/">Website</a> ·
  <a href="docs/GUIDE.md">User guide</a> ·
  <a href="https://kkkermit.github.io/Statsify/#changelog">What's new</a>
</p>

<p align="center">
  <a href="https://github.com/Kkkermit/Statsify/releases/latest"><img src="https://img.shields.io/github/v/release/Kkkermit/Statsify?include_prereleases&sort=semver" alt="Latest release" /></a>
  <a href="https://github.com/Kkkermit/Statsify/actions/workflows/ci.yml"><img src="https://github.com/Kkkermit/Statsify/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="https://github.com/Kkkermit/Statsify/actions/workflows/codeql.yml"><img src="https://github.com/Kkkermit/Statsify/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Kkkermit/Statsify" alt="Licence: Apache-2.0" /></a>
  <a href="https://buymeacoffee.com/Kkermit"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-Kkermit-FFDD00?logo=buymeacoffee&logoColor=black" alt="Buy me a coffee" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/overview.webp" alt="Overview: the song that's playing, listening time, plays, top artist and streak for the last 30 days, with the queue beside the page" width="900" />
</p>

## What it does

**Your stats**

- **Top charts:** your top songs, artists, albums and genres of the last 4 weeks, 6 months and year.
- **Your whole history:** import your Spotify data export to see every stream since your first, for
  all time or any dates. Select a song, artist or album to see how often you played it, for how
  long, and when you first heard it.
- **Insights:** streaks, the hours and days you listen, records, skips, forgotten favourites, and
  totals for every year.
- **The rest of your export, if you like:** songs you saved and never played, playlists you've left
  alone, what you search for, past Wrapped and how Spotify describes your taste. You choose what to
  keep.

**Your music**

- **Player:** choose what plays, on any of your Spotify devices, with 30-second previews and keyboard
  shortcuts. The desktop app starts Spotify hidden for you when it isn't running.
- **Queue:** see what's next beside the page or in a window, skip straight to a song, add whole
  albums, and save it as a playlist.
- **Lyrics** that follow the song word by word, and a full-screen player in the colours of its cover.
- **Library:** your playlists, liked songs, albums and artists, with search, sorting and stats, and
  your own folders and pins.
- **New releases** from the artists you listen to, and **instant playlists** made from your stats.

**Your way**

- **Layout:** arrange the Overview's widgets, the sidebar and the sections of other pages, and pick
  the page Statsify opens on.
- **Look:** five themes, any accent colour, colours that follow the playing song, and a see-through
  window.
- **Accessible:** built to WCAG 2.2 AA, usable by keyboard alone, with a reduced-motion setting.

The [user guide](docs/GUIDE.md) covers all of it.

<p align="center">
  <img src="docs/screenshots/insights.webp" alt="Insights: lifetime listening time, plays, streaks, skip rate and listening-over-time chart" width="440" />
  <img src="docs/screenshots/full-screen.webp" alt="Full-screen player: the cover beside the lyrics, the line being sung lit up" width="440" />
</p>

## What you need

| To...                   | You need                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Look around             | Nothing. Choose **Explore the demo**, which uses made-up data.                                                                           |
| See your own stats      | A free Spotify **Client ID**, [made once in about two minutes](#one-time-spotify-setup-about-2-minutes). Whoever makes it needs Premium. |
| Control playback        | Spotify Premium, and the Spotify app on the computer, phone or speaker that plays the music. Statsify is the remote.                     |
| See your lifetime stats | Your [Spotify data export](#import-your-full-history-optional). It's free. The last year takes about 5 days to arrive, the rest about 30. |

If you don't have Premium, someone who does can make the Client ID and add your account to it. You
then get everything except playback control: stats, library, lyrics and 30-second previews.

## Install

Download the file for your system from the
[latest release](https://github.com/Kkkermit/Statsify/releases/latest):

| System                              | File                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Windows** 10 and 11               | `Statsify_<version>_x64-setup.exe`: installs for you only, no admin needed (or the `.msi`, or the portable `.exe`)   |
| **macOS** (Apple silicon and Intel) | `Statsify_<version>_universal.dmg`                                                                                   |
| **Linux**                           | `Statsify_<version>_amd64.deb` (Debian, Ubuntu, Mint...) or `Statsify_<version>_amd64.AppImage` (most distributions) |

The installers aren't code-signed yet, so Windows and macOS can't verify who made them and ask you
to confirm the first time:

- **Windows:** SmartScreen says "Windows protected your PC". Choose **More info → Run anyway**.
- **macOS:** open the `.dmg` and drag Statsify to Applications. Open it once; macOS says it can't
  check the app. Then open **System Settings → Privacy & Security**, scroll down and choose
  **Open Anyway** (on macOS 14 and earlier, Control-click the app → **Open** also works). If macOS
  says Statsify "is damaged and can't be opened", it means the app isn't signed, not that it's
  damaged: run `xattr -dr com.apple.quarantine /Applications/Statsify.app` in Terminal, then open it.
- **Linux:** `sudo apt install ./Statsify_<version>_amd64.deb`, or make the AppImage executable
  (`chmod +x Statsify_*.AppImage`) and run it. The tray icon needs a desktop with AppIndicator
  support (on GNOME, the _AppIndicator and KStatusNotifierItem Support_ extension).

**To update**, install the new version over the old one; Statsify doesn't update itself yet. Your
history, settings and sign-in are kept. On Windows, if the old version's uninstaller asks, leave
**Delete the application data** unticked: ticked, it erases them.

The guide has [more on installing](docs/GUIDE.md#installing-updating-and-uninstalling): checking a
download, the portable `.exe`, uninstalling, and hosting the web version yourself.

## One-time Spotify setup (about 2 minutes)

Statsify signs in to Spotify with your own **Client ID**, a free key you make once in Spotify's
developer dashboard. Choose **Connect Spotify** and the app walks you through it:

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), sign in with your
   Spotify account and choose **Create app**. Any name and description will do.
2. Under **Redirect URIs**, add the address Statsify's setup screen shows, exactly. For the desktop
   app it's `http://127.0.0.1:43821/callback` (not `localhost`, which Spotify refuses). Tick
   **Web API** and **Web Playback SDK**, and save.
3. Under **User Management**, add the email address of each Spotify account that will use Statsify
   (up to five).
4. Copy the **Client ID** from your Spotify app's **Basic Information** page (or that page's whole
   address), paste it into Statsify and choose **Save and sign in**. Your browser opens for you to
   approve access; then come back to Statsify.

The Client ID isn't a password, and there's no client secret to copy. You type your password on
Spotify's own page only.

If Spotify's page says _INVALID_CLIENT_, the Client ID or the redirect address isn't quite right:
[how to fix it](docs/GUIDE.md#changing-your-client-id).

### Why do I need my own Client ID?

Statsify has no server, so there's no Statsify account at Spotify for everyone to share. Spotify also
has rules for apps like this one (it calls them Development Mode apps):

- At most **five** Spotify accounts can use one Client ID, each added under **User Management**. So
  each person, or a household, makes their own.
- The account that makes it needs **Spotify Premium**.
- **Controlling playback** needs Premium on every account that does it.

### Import your full history (optional)

Spotify only shares your last 50 plays with apps, so your lifetime stats come from the data export
that Spotify makes for you:

1. On [spotify.com/account/privacy](https://www.spotify.com/account/privacy/), tick both and request
   them:
   - **Account data**, within about 5 days: the last year of plays, your library, playlists,
     searches, Wrapped and more.
   - **Extended streaming history**, within about 30 days: every play since you joined.
2. Confirm the request in the email Spotify sends you. Another email comes when each is ready:
   download the `.zip` soon, as the link expires.
3. Drop each `.zip` on Statsify's **Import history** page, just as it is. It's read on your computer;
   nothing is uploaded.

Your plays are added straight away. If the export holds more, Statsify lists it and asks what to
keep; keep nothing and everything works as before. It never opens the files about your payments,
address, contact details, messages, customer service chats or precise location.

From then on, Statsify adds new plays itself while it's open or in the tray. See
[Your listening history](docs/GUIDE.md#your-listening-history) in the guide.

## Your data and privacy

- **No servers, no tracking, no analytics.** Statsify talks only to Spotify and, for lyrics, to
  [LRCLIB](https://lrclib.net), which gets the song's title, artist, album and length and nothing
  about you. You can turn lyrics off in **Settings → Lyrics**.
- **It stays with you.** The desktop app keeps your history, and anything you kept from your export, in
  one SQLite file that you can open, query and back up ([where it is](docs/DATABASE.md#where-it-is)).
  Your settings and sign-in are on your computer too. The web version keeps everything in your browser.
- **Permissions:** Statsify asks Spotify only for what its features use: seeing your profile, top
  items, recently played, library, playlists and followed artists; seeing and controlling playback;
  and making private playlists, adding songs to your own and collaborative playlists, and liking
  songs. It never removes or reorders songs in a playlist, and never deletes one. The web version also
  asks for streaming and your email address, which Spotify's in-browser player requires; Statsify
  never reads the address.
- **Leaving:** **Settings → Account → Sign out and erase data** deletes your history and what you kept
  from your export from this device, and changes nothing in your Spotify account. To take away
  Statsify's access, remove it on Spotify's [Manage apps](https://www.spotify.com/account/apps/) page.

More in [SECURITY.md](SECURITY.md#how-statsify-protects-your-data).

## FAQ

**Can friends or family use it?** Yes, up to five Spotify accounts per Client ID. Add each one under
**User Management** and give them the Client ID. Everyone signs in with their own Spotify account on
their own device.

**Can Statsify play music by itself?** The desktop app can't: Spotify's music is protected, and on a
computer only Spotify's own apps can play it, so Statsify tells the Spotify app what to play. With
Premium, the web version can also play in the browser tab.

**Why are some numbers or features missing?** Since February 2026, Spotify leaves popularity scores,
follower counts, artists' top tracks and other people's playlists out of what it shares with apps
like Statsify. Statsify says where something isn't available instead of showing zeros.

**Why are plays missing from Streams or All time?** Spotify only shares your last 50 plays. If
Statsify is closed while you play more than that, it misses the oldest. Your next data export fills
the gaps.

**Something isn't working?** [Troubleshooting](docs/GUIDE.md#troubleshooting) lists the messages you
might see and what to do about each.

## Build from source

Statsify is a React and TypeScript app; the desktop version runs it in a [Tauri](https://v2.tauri.app)
(Rust) window. You need [Node.js](https://nodejs.org/) 26 or newer, and for the desktop app
[Rust](https://rustup.rs/) 1.92 or newer plus the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```bash
git clone https://github.com/Kkkermit/Statsify.git
cd Statsify
npm ci
npm run dev           # the web app on http://127.0.0.1:5173
npm run desktop:dev   # or the desktop app, with hot reload
```

The web app on that address needs `http://127.0.0.1:5173/callback` as a redirect URI.
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) has every command, the tests and debugging.

## Documentation

| Document                              | For                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| [User guide](docs/GUIDE.md)           | Using Statsify: playing music, your history, library, lyrics, layout, troubleshooting |
| [History database](docs/DATABASE.md)  | Where your history file is, its schema and example queries, backups                   |
| [Security policy](SECURITY.md)        | Reporting a vulnerability privately, and how Statsify protects your data              |
| [Contributing](CONTRIBUTING.md)       | Ways to help, branches, commits, pull requests and code style                         |
| [Development](docs/DEVELOPMENT.md)    | Setting up on Windows, macOS or Linux, commands, testing and debugging                |
| [Architecture (AGENTS.md)](AGENTS.md) | How the code works, every folder, conventions; for contributors and AI coding agents  |
| [Releasing](docs/RELEASING.md)        | Versions and the release pipeline, for maintainers                                    |

## Contributing and support

- **Found a bug or have a question?** Open an
  [issue](https://github.com/Kkkermit/Statsify/issues/new/choose).
- **Found a security problem?** Please report it privately, as [SECURITY.md](SECURITY.md) describes.
- **Want to contribute?** Start with [CONTRIBUTING.md](CONTRIBUTING.md), and please follow the
  [Code of Conduct](CODE_OF_CONDUCT.md).
- **Like Statsify?** Star the repository, tell a friend, or
  [buy me a coffee](https://buymeacoffee.com/Kkermit).

## Roadmap

Ideas for future versions, roughly in order:

- Auto-updates from signed releases, tokens in the operating system's keychain, code-signed
  installers (no more SmartScreen or Gatekeeper prompts).
- Global media keys, a compact always-on-top mini player, start with Windows.
- Shareable "year in review" cards, comparing two periods side by side, playlist tools (find
  duplicates, sort and save).
- Translations.

## Licence and disclaimer

Statsify is licensed under [Apache-2.0](LICENSE). It is an independent project and is **not
affiliated with, endorsed by or sponsored by Spotify AB**. Spotify is a trademark of Spotify AB.
Demo-mode artists, tracks and artwork are fictional and generated.
