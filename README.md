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
  <a href="docs/README.md">User guide</a> ·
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
  <img src="docs/screenshots/overview.webp" alt="Overview: the song that's playing, listening time, streams and top artist for the last 30 days, and your streak, with the queue beside the page" width="900" />
</p>

## What it does

- **Your stats:** top songs, artists, albums and genres, for this month, the year or everything you've
  ever played. Streaks, listening hours, a calendar, records and forgotten favourites.
- **Your music:** choose what plays on any of your Spotify devices, with a queue you can see and synced
  lyrics that light up word by word. The desktop app starts Spotify hidden for you.
- **Your library:** playlists, liked songs, albums and artists, with your own folders and pins, new
  releases from your artists, and playlists made from your stats.
- **Your way:** arrange the pages, choose a theme and any accent colour, or let the playing song set
  the colours. Built to WCAG 2.2 AA and usable by keyboard alone.
- **Your data:** on your computer, in a file you own. A demo shows it all without a Spotify account.
- **Up to date:** the desktop app tells you when a new version is out, and installs it with one button.

[All the features](docs/features.md)

<p align="center">
  <img src="docs/screenshots/insights.webp" alt="Insights: lifetime listening time, streams, streaks, skip rate and a chart of listening over time" width="49%" />
  <img src="docs/screenshots/full-screen.webp" alt="The full-screen player: the cover beside the lyrics, the line being sung lit up" width="49%" />
</p>

## Quick start

1. **Download** the file for your system from the
   [latest release](https://github.com/Kkkermit/Statsify/releases/latest). The installers aren't
   code-signed yet, so Windows and macOS ask you to confirm the first time:
   [how to install on each system](docs/install.md).

   | System                              | File                                                                  |
   | ----------------------------------- | --------------------------------------------------------------------- |
   | **Windows** 10 and 11               | `Statsify_<version>_x64-setup.exe`                                    |
   | **macOS** (Apple silicon and Intel) | `Statsify_<version>_universal.dmg`                                    |
   | **Linux**                           | `Statsify_<version>_amd64.deb` or `Statsify_<version>_amd64.AppImage` |

2. **Look around** with **Explore the demo**, or **connect Spotify** with a free Client ID you make
   once, in about two minutes: [how to, step by step](docs/spotify-setup.md). Controlling playback
   needs Spotify Premium; [what you need](docs/install.md#what-you-need) has the details.
3. **Import your history** when you like, to see every stream since your first:
   [how to get it from Spotify](docs/importing.md).

**Or run it from source.** Statsify is a React and TypeScript app; the desktop version runs it in a
[Tauri](https://v2.tauri.app) (Rust) window. You need [Node.js](https://nodejs.org/) 26 or newer, and
for the desktop app [Rust](https://rustup.rs/) 1.92 or newer and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```bash
git clone https://github.com/Kkkermit/Statsify.git
cd Statsify
npm ci
npm run dev           # the web app on http://127.0.0.1:5173
npm run desktop:dev   # or the desktop app, with hot reload
```

The web app on that address needs `http://127.0.0.1:5173/callback` as a redirect URI.
[Development](docs/DEVELOPMENT.md) has every command, the tests and debugging.

## Documentation

[The whole list](docs/README.md), also on
[Statsify's website](https://kkkermit.github.io/Statsify/docs/).

| For using Statsify                                                                                                                       | What's in it                              |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| [Install](docs/install.md), [connect to Spotify](docs/spotify-setup.md), [import your history](docs/importing.md)                        | Getting started, and updating             |
| [Playing music](docs/playing.md), [lyrics and full screen](docs/lyrics.md), [your stats](docs/stats.md), [your library](docs/library.md) | What each part does                       |
| [Make it yours](docs/customising.md), [shortcuts and tips](docs/shortcuts.md)                                                            | Colours, layout, the keyboard             |
| [Troubleshooting](docs/troubleshooting.md), [FAQ](docs/faq.md)                                                                           | When something doesn't work               |
| [Privacy](docs/privacy.md), [history database](docs/DATABASE.md)                                                                         | What's kept, where, and how to back it up |

| For contributors                                                                           | What's in it                                              |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| [Contributing](CONTRIBUTING.md), [development](docs/DEVELOPMENT.md)                        | Ways to help, setting up, tests, debugging                |
| [Architecture](AGENTS.md)                                                                  | How the code works; for contributors and AI coding agents |
| [Releasing](docs/RELEASING.md), [security policy](SECURITY.md), [roadmap](docs/roadmap.md) | Releases, reporting a vulnerability, what's next          |

## Contributing and support

- **Found a bug or have a question?** Open an
  [issue](https://github.com/Kkkermit/Statsify/issues/new/choose).
- **Found a security problem?** Please report it privately, as [SECURITY.md](SECURITY.md) describes.
- **Want to contribute?** Start with [CONTRIBUTING.md](CONTRIBUTING.md), and please follow the
  [Code of Conduct](CODE_OF_CONDUCT.md).
- **Like Statsify?** Star the repository, tell a friend, or
  [buy me a coffee](https://buymeacoffee.com/Kkermit).

## Licence and disclaimer

Statsify is licensed under [Apache-2.0](LICENSE). It is an independent project and is **not
affiliated with, endorsed by or sponsored by Spotify AB**. Spotify is a trademark of Spotify AB.
Demo-mode artists, tracks and artwork are fictional and generated.
