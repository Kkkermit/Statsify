# AGENTS.md

A guide to the Statsify codebase for AI coding agents and new contributors: what the app is, where
things live, how data flows, the rules the code follows, and what "done" means. Read it before
changing code. Human-facing docs: [README.md](README.md) (the front page and quick start),
[docs/README.md](docs/README.md) (the list of the user documentation, one page per topic),
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) (setting up, commands, testing, debugging), [docs/DATABASE.md](docs/DATABASE.md) (history file format),
[docs/RELEASING.md](docs/RELEASING.md) (versions and the release pipeline),
[CONTRIBUTING.md](CONTRIBUTING.md) (workflow), [SECURITY.md](SECURITY.md).

## What Statsify is

Statsify shows a Spotify user's listening stats, browses their library and remote-controls
playback. It is one React app that ships two ways:

- a **web app** (Vite build, any static host or `npm run dev`), and
- a **desktop app** for Windows, macOS and Linux: the same UI inside a Tauri 2 shell (Rust), which
  adds a tray icon, a loopback sign-in listener, a SQLite listening-history database, starting
  the Spotify app hidden and updating itself.

There is **no backend**. The app talks directly to the Spotify Web API with the user's own
OAuth token (PKCE, no client secret) and to [LRCLIB](https://lrclib.net) for lyrics. Each user
brings their own Spotify **Client ID** (Spotify's Development Mode allows five users per app).
Lifetime stats come from the user's **Spotify data export**, imported locally, plus plays the app
records from "recently played" while it runs. **Demo mode** runs the whole app on fictional data
with no account and no network; the end-to-end tests use it.

## Tech stack

| Layer         | Choice                                                                                  |
| ------------- | --------------------------------------------------------------------------------------- |
| UI            | React 19, TypeScript 7 (strict), React Router 8 (lazy routes)                           |
| Build         | Vite 8 (Rolldown), Tailwind CSS 4 through `@tailwindcss/vite` (no Tailwind config file) |
| Server state  | TanStack Query 5                                                                        |
| Client state  | Zustand 5 (some stores persisted to `localStorage`)                                     |
| Lists, motion | TanStack Virtual; CSS keyframes and transitions                                         |
| Storage (web) | `localStorage` (small state), IndexedDB via `idb` (history, lyrics cache)               |
| Imports       | `fflate` (zip) in a Web Worker                                                          |
| Icons, font   | `lucide-react`, Figtree (bundled via `@fontsource-variable`, no network fonts)          |
| Charts        | Hand-built SVG and a WebGL shader (album-colour waves)                                  |
| Desktop       | Tauri 2 (Rust 2021, MSRV 1.92), `rusqlite` (bundled SQLite)                             |
| Tauri plugins | `opener`, `single-instance`, `window-state`, `updater`                                  |
| Tests         | Vitest + Testing Library (jsdom), Playwright + `@axe-core/playwright`, `cargo test`     |
| CI/CD         | GitHub Actions: CI, desktop installers, tagged releases, CodeQL, PR labels (see Testing) |

Node 26+ (`.nvmrc`; the long-term-support line until April 2029), npm with exact versions
(`.npmrc` `save-exact`).

## Commands

```bash
npm ci                    # install (exact versions from package-lock.json)
npm run dev               # web app on http://127.0.0.1:5173 (never "localhost": Spotify rejects it)
npm run desktop:dev       # desktop app with hot reload (runs the dev server itself)
npm run desktop:build     # desktop installers for this OS
npm run typecheck         # tsc -b (app, node and site configs)
npm run lint              # eslint . (cached: after the first time, only changed files)
npm test                  # vitest run (unit + component)
npm run build             # typecheck + vite build -> dist/
npm run preview           # serve dist/ on http://127.0.0.1:4173
npm run e2e               # Playwright: builds, previews on :4173, runs desktop/tablet/phone
E2E_PORT=4801 npm run e2e # the same on another port (several runs on one machine)
npm run check             # typecheck + lint + test + build
npm run version:set -- 1.2.0  # set the version in all six places (--check 1.2.0, --print)
npm run site:dev          # the website (site/) on http://127.0.0.1:5174
npm run site:build        # the website -> site/dist/ (site:preview serves it on :4174)
npm run site:test         # the website's Playwright tests (builds it first)

# Rust (inside src-tauri/). The crate embeds dist/, so build the web app first or create a
# placeholder: mkdir -p dist && echo '<!doctype html><title>ci</title>' > dist/index.html
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

Ports are fixed (`strictPort`): 5173 dev, 4173 preview/e2e, 43821 desktop sign-in listener,
5174 and 4174 the website's dev server and preview.

## Repository map

```
app/                 the React app (web and desktop UI)
src-tauri/           the desktop shell (Rust, Tauri 2)
e2e/                 Playwright specs and their fakes
site/                the website on GitHub Pages: downloads, changelog, set-up guide, and docs/ as pages
scripts/             test set-up, repository-wide checks, the version script
docs/                user documentation (lower-case names, also pages of the website), development, database and release docs, screenshots
public/              static files served as-is (icons, web manifest, logo)
.github/             workflows, release-notes and PR-label config, funding, CODEOWNERS, issue and PR templates, Dependabot
index.html           entry page; its inline script applies the saved theme before first paint
```

### `app/`

| Folder        | What lives there                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (root)        | `main.tsx` (installs the developer log, mounts the app), `App.tsx` (router, providers, session boundary), `routes.ts` (the page loaders and prefetching), `vite-env.d.ts`                                                                                                                                                                                                                                                  |
| `spotify/`    | Sign-in (PKCE helpers, token lifecycle), the Web API client, one function per endpoint, normalisers from raw JSON to domain types, TanStack Query hooks, domain types; `demo/` holds the mock API and fictional catalogue for demo mode                                                                                                                                                                                    |
| `history/`    | The listening-history dataset (columnar typed arrays), export parsers and the import Web Worker, "recently played" sync, storage (IndexedDB on web, SQLite via Rust on desktop), save diffs, CSV export, the generated demo history                                                                                                                                                                                        |
| `accountData/` | What else Spotify's "Account data" export holds, kept only if the user says so: the parts (`types.ts`), their checks, limits and merging (`parts.ts`), reading them from the files (`files.ts`, `reader.ts`, `recaps.ts` for Wrapped and Sound Capsule, in the import worker), what they say (`insights.ts`, `adInterests.ts`), storage and the store, the demo's fictional export |
| `analytics/`  | Pure functions over the dataset and top lists: totals, streaks, heatmaps, rankings, streams over a period, per-song/artist/album details, This week and On this day                                                                                                                                                                                                                                                        |
| `player/`     | The playback store (Spotify Connect via the Web API), polling boost, starting Spotify hidden (desktop), resume-where-you-stopped, 30-second previews, the optional Web Playback SDK                                                                                                                                                                                                                                        |
| `lyrics/`     | LRCLIB lookup, IndexedDB cache, LRC and Lyricsfile parsers, the word/line timeline, the animation-frame clock, demo lyrics                                                                                                                                                                                                                                                                                                 |
| `visuals/`    | Album-colour palette extraction, the WebGL wave background, the app-wide backdrop, window full screen and the immersive player state, the Windows window material (policy and controller)                                                                                                                                                                                                                                 |
| `settings/`   | The persisted settings store (validated and migrated), applying settings to `<html>`, the accent-colour token engine, per-playlist sort preferences; the layout (`layout.ts`: the store, the Overview's widgets and their options; `start.ts` the start page, which `startRoute.ts` and `startPage.ts` open, `pageOptions.ts` the other parts) and the colours (`colors.ts`, the tint maths in `tint.ts`)                                                                                                                       |
| `library/`    | Your own playlist folders and sidebar pins (kept locally per account); liking songs (`liked.ts`) and adding them to playlists (`addToPlaylist.ts`) in your Spotify library                                                                                                                                                                                                                                                 |
| `releases/`   | New releases: the artists to check and their ranking, the paced scan, what counts as new, its IndexedDB store and seen state, the page's and widget's view (`useReleases`), the badge's count and the start-up trigger                                                                                                                                                                                                     |
| `media/`      | Artwork and names for history items: from answers already here, else looked up near the screen, cached                                                                                                                                                                                                                                                                                                                     |
| `updates/`    | New versions of the desktop app: when to check, what is offered (`offer.ts`, the small part start-up holds), downloading and installing (`updates.ts`), checking the shell's answer (`release.ts`) |
| `lib/`        | Small shared modules: runtime config (`env`), the Tauri bridge (`platform`), the developer log and its masking (`redact`), checks for untrusted values (`validate`), safe `localStorage` wrappers (`storage`: `appStorage`, `writeJSON`; `webStorage` holds for the session what localStorage refused) and the desktop copy of what they hold (`keptState`), IndexedDB connections (`database`), formatting, hooks, toasts and announcements, error messages, image sizing, search matching, the clipboard, state that Back brings back (`backState`), or that a page's address holds (`addressState`), `cn`                                                                                                                                                                              |
| `pages/`      | One lazy-loaded component per route (Overview, Top, Streams, Recent, Insights, Library, New releases, Playlist, Artist, Album, Search, Now playing, Lyrics, Import, Settings, Updates, Setup, Callback, Landing, errors)                                                                                                                                                                                                            |
| `components/` | `ui/` (design-system primitives: buttons, controls, dialog, menu, tooltips, layout, loading/empty/error states), `layout/` (app shell, sidebar, top bar, title bar (its Mac form too), the Mac close button (`useMacWindowClose`), mobile nav, overlays, `nav.ts`), `charts/`, `media/` (artwork, cards, track lists), `pageOptions/` (View options, card pages as lists, a header's ⋯ menu with "Open Statsify here"), `player/`, `lyrics/`, `history/` (rankings, all time, detail sheet), `insights/` (the Insights page sections and their data), `accountData/` (choosing what to keep of an export, and what was kept), `library/` (folder dialogs, playlist card menu, instant playlists, the heart, "Add to playlist"), `releases/` (the New releases cards, status, widget and badge), `customise/` (customise mode, its bar and edit frames, reordering lists and drags), `widgets/` (the Overview's widgets, their registry and frame, the gallery), `immersive/`, `devlog/` (panel, right-click menu), `settings/` (setting groups, theme and accent pickers, account), `auth/` (signing in, the "sign in again" prompt), `brand/` |
| `styles/`     | `index.css`: Tailwind import, design tokens per theme, component classes, keyframes, reduced-motion rules                                                                                                                                                                                                                                                                                                                  |

Tests sit next to the code they test (`*.test.ts` / `*.test.tsx`).

### `src-tauri/`

| Path                        | What it is                                                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.rs`               | Entry point; hides the console window in Windows release builds                                                                  |
| `src/lib.rs`                | `run()`: plugins (window state without decorations), tray and history-path set-up, the Dock's reopen on macOS; `with_commands` (every command and its state); `app_info`, `open_devtools` |
| `src/oauth.rs`              | Loopback OAuth listener (`oauth_listen`, `oauth_cancel`)                                                                         |
| `src/history.rs`            | The listening history (`history_load/stage/apply/delete/info`) and the binary load format; `src/history/database.rs` is its SQLite file: schema and migrations, opening it, the shared connection; `src/history/tests/` has files as every released version made them |
| `src/account_data.rs`       | What was kept of a data export (`account_data_load/save/delete`): one JSON text per account, in the history database |
| `src/app_state.rs`          | A copy of the UI's saved state (`state_load/save`): `app-state.json` in the local data folder, written atomically with a generation, restored when the WebView's storage lost it; a newer format is refused untouched |
| `src/spotify_app.rs`        | Starting the Spotify app hidden (`spotify_launch_hidden`): a pure `plan()` per OS, process spawning, the "already running" check |
| `src/updates.rs`            | New versions (`update_check/download/cancel/install`), around Tauri's updater: how this copy can be updated, one download at a time, and only what the built-in key signed |
| `src/lock.rs`               | `lock()`: takes a mutex whether or not it is poisoned |
| `src/whole_file.rs`         | `replace()`: a new file written beside the old one, flushed, then renamed over it (the saved state, the AppImage) |
| `src/tray.rs`               | Tray icon and menu (`set_tray_tooltip`); forwards playback actions to the UI as `tray-action` events                             |
| `src/window_material.rs`    | Mica / Acrylic behind the window (`window_set_material`): a pure `plan()`, and on Windows the window subclass that keeps it drawn while inactive |
| `assets/oauth-done.html`    | The page the browser shows after a successful sign-in                                                                            |
| `capabilities/default.json` | Permissions for the main window (least privilege)                                                                                |
| `capabilities/macos.json`   | macOS only (`"platforms": ["macOS"]`): `core:window:allow-destroy`, for the window's own close button answered by the UI          |
| `icons/`                    | App icons: the round logo for Windows and Linux; `icon.icns`, a full square made from `macos.svg`, for macOS (docs/DEVELOPMENT.md) |
| `tauri.conf.json`           | Window, bundle targets, identifier (fixes the data folder; never change it), CSP                                                 |
| `tauri.macos.conf.json`     | macOS: the same main window with the system's frame (traffic lights over the title bar); merged over `tauri.conf.json` on a Mac  |
| `linux/xdg-open`            | Opens links from the AppImage (`bundle > linux > appimage > files`): the system's `xdg-open`, without the environment the AppImage sets for itself |
| `windows/installer-hooks.nsh` | NSIS hooks (`bundle > windows > nsis > installerHooks`): after installing, and after the finish page makes the desktop shortcut, tell Windows to redraw icons (an updated exe otherwise leaves a blank shortcut icon) |
| `tests/`                    | Integration tests through Tauri's IPC layer with the mock runtime: history commands, what was kept of an export, the sign-in listener, the launcher, the window material's arguments, the saved state across restarts, the app killed mid-save (`process_kill.rs`), and what holds for every command (`every_command_ipc.rs`: remote origins and bad arguments refused, answers off the main thread); a history benchmark. `common/` has the mock app under the shipped config, calls and temp folders |

### `e2e/`, `scripts/`, `docs/`

- `e2e/*.spec.ts`: Playwright specs (see [Testing](#testing)), one per thing they cover. What they share:
  - `helpers.ts`: finding things, opening pages, seeding storage, axe; `pixels.ts` measures backgrounds.
  - `mock-spotify.ts` fakes the Web API and the accounts service with scriptable scenarios
    (`refresh: "rotating"` refuses a spent refresh token, as Spotify does), `mock-catalogue.ts` makes its
    songs, playlists, releases and pictures, and `mock-lrclib.ts` fakes the lyrics. `respond.ts` has the
    answers a spec's own routes give.
  - `fake-desktop.ts` fakes the Tauri bridge (full screen and maximised included; the Windows app, a Mac
    with `os: "macos"` or Linux with `os: "linux"`, each with its WebView's user agent, which `desktopOs`
    goes by when there is no build platform; the saved-state file; `setFault(cmd, { delayMs | error |
    hang | times })` makes any app command slow, fail or never answer, reloads included).
    `fake-history.ts` is its history database, kept in the test (outside the page) and answered in the
    SSH1 load format, so it survives reloads. `fake-connect.ts` has Spotify Connect devices that come
    online.
  - `fake-export.ts` makes fictional Spotify data exports, private files and all, for unit tests too:
    one in the shapes of 2024 and one as they came at the end of 2026 (`newerAccountDataFiles`).
- `scripts/setupTests.ts`: Vitest set-up (jest-dom matchers, fake IndexedDB, jsdom polyfills for
  `matchMedia`, observers, `<dialog>`, scrolling). `scripts/filenames.test.ts`: fails if two paths
  differ only by case (they would clash on Windows and macOS). `scripts/xdg-open.test.ts` runs the
  AppImage's `xdg-open`. `scripts/tauri-config.test.ts`: the update key is one the app can read, the
  Mac window entry is the base one plus exactly the Mac keys, and its capability is macOS-only.
  `scripts/links.test.ts`: every link and anchor between the Markdown files leads somewhere, and so
  do the links to them from the app, the website, the issue templates and the workflows.
  `scripts/csp.test.ts`: the policies the two builds write allow their inline script.
  `scripts/set-version.mjs`: sets or checks the version in `package.json`, `package-lock.json`,
  `tauri.conf.json`, `Cargo.toml` and `Cargo.lock` (`npm run version:set`), all of them or none.
  `scripts/update-manifest.ts`: writes a release's `latest.json` and checks its signatures (see
  [Updates](#updates)).
- `site/`: the project's website, published by `pages.yml` at https://kkkermit.github.io/Statsify/.
  Plain TypeScript and CSS built by its own Vite config (`site/vite.config.ts`, with a `<meta>`
  CSP), no framework and no network calls. Its releases come from git while it builds: each
  `v*` tag is a release, and the commit subjects since the tag before it (squash-merged pull
  request titles) are its changes, bundled into the page as `virtual:releases`. Download links
  follow the file names `release.yml` gives; keep `downloadsFor` in `releases.ts` in step with
  it (`releases.ts` is the pure part). `index.html` is the home page: `main.ts` adds its downloads,
  changelog, install tabs and help search, `page.ts` what every page has (the header's menu, copy
  buttons). It uses the app's colours and font and follows the system's light or dark mode.
  **The documentation pages** (`docs/<name>.html`) have no file here: `pages.ts` makes each from
  `docs/<name>.md` and `partials/doc.html` while the site builds, through `markdown.ts` (`marked`,
  a development dependency that never reaches the browser; everything is escaped, and `<kbd>` is the
  only HTML a document can use). The menu, and the order Previous and Next follow, are the lists in
  `docs/README.md`: a user document missing from it, or a link to a file that doesn't exist, stops
  the build. Links between documents become links between pages, those to other files lead to GitHub.
  The home page's Troubleshooting and FAQ are `docs/troubleshooting.md` (its `##` parts made only of
  `###` questions) and `docs/faq.md`, and its search looks through the other documents' sections too
  (`virtual:docs-search`, fetched when someone searches; `search.ts` makes words and text alike, quotes,
  hyphens and spelling aside). `partials/` has the parts both kinds of
  page share. Everything reads without JavaScript. `e2e/` has its Playwright tests and the fixture
  release list they build with (`SITE_RELEASES`). Only the home page's features and set-up guide are
  written twice: keep them in step with `docs/`.
- `docs/`: files with **lower-case names are for users** and are pages of the website too:
  `features`, `install` (updating and uninstalling too), `spotify-setup`, `importing`, `playing`,
  `lyrics` (full screen too), `stats`, `library` (New releases too), `customising`, `shortcuts`,
  `troubleshooting` (a `###` per message, so each has a link), `faq` (a `##` per question), `privacy`
  and `roadmap`; `README.md` lists them. The **upper-case ones are for contributors** and stay on
  GitHub: `DEVELOPMENT.md` developer set-up and debugging, `DATABASE.md` the SQLite schema and binary
  format, `RELEASING.md` the release process. Say each thing on one page and link to it from the
  others. Buttons, menus and messages are quoted word for word as the app shows them.
  `screenshots/` has the pictures (WebP: the website reads their size).

## Architecture and data flow

### Boot and the app shell

`main.tsx` installs the developer log first (so it sees everything), then renders `App` inside an
error boundary. `App.tsx` sets up TanStack Query, the router (`BrowserRouter`: nothing uses React
Router's data router, which would add 18 KB to start-up), the tooltip layer, the right-click menu
and the developer-log panel. Routes
other than `/setup` and `/callback` sit behind a session guard (signed-out users see the landing
page). A **session boundary** clears the query cache (what is still on screen, after a sign-in as
someone else in another tab, is asked for again: `forgetAnswers`), history, sync status and player,
and closes the details sheet, a 30-second preview, the full-screen player and any toasts (but
`ofApp`, news of Statsify's own), whenever the session changes (status, or `session` in the auth
store), and clears the playlists kept on this device when a sign-in ends, so one account's data
never leaks into another's (or into the demo). Modules that start-up doesn't load follow the auth
store themselves instead (the history pictures in `media/art.ts`, the web player, the "sign in
again" prompt), so the boundary doesn't bring them in.

`AppShell` (in `components/layout/`) wires the long-running behaviour: playback polling, history
loading and syncing, the tray and tooltip (desktop), keyboard shortcuts, the detail sheet, the "Add
to playlist" and "Sign in again" dialogs, the immersive player and the album backdrop. Keyboard
shortcuts live in `useShortcuts.ts` and focus handling after navigation in `useRouteFocus.ts`, next
to it, with where `<main>` is scrolled to: a link opens a page at its top, Back and Forward return
to where that page was left (waiting up to 5 s for it to load, unless the user scrolls first), and
give focus back to the control it was left by: the last one used in `<main>`, noted by where it leads
or its name and by its place, since the page is drawn anew. What
a page shows (its period, list or tab) is in its address (`useAddressState`, `lib/addressState.ts`,
which leaves out what the page starts with), so links can lead to it. A new address is drawn in the
background, so its control takes `chosen` from the hook, which changes at once. How a page is looked
at (a search, a sort) comes back with it through `useBackState` (`lib/backState.ts`), a `useState`
kept in memory per history entry until the session changes. Pages are lazy-loaded: the page before
stays on screen while the next one's code downloads, with a progress line under the top bar
(`usePageLoading` in `routes.ts`). A crash inside a page shows a route-level error while navigation
and the player keep working.

**Prefetching** (`routes.ts`): every page's loader is wrapped so the route (`React.lazy`), hovers
and the idle preload share one load per page (loaded code is never fetched again; a failed load is
tried again next time). `prefetchLinks` (one listener, in `App.tsx`) covers every link in the app:
60 ms of a mouse or pen resting on it, or keyboard focus, starts loading its page's code. Touch
prefetches nothing (a finger may be there to scroll), and no link asks Spotify for data ahead of a
click: most links rested on aren't followed, and requests are few (a used-up quota stops the app for
hours). Buttons that open a page spread `prefetchOnIntent(to)`. Two seconds after the page on screen
has its code and the window has loaded, the next idle moment fetches `LIKELY_NEXT` (Top, Library,
Search, Now playing, Streams, Insights, playlists, artists, albums) side by side, never with
Save-Data or on 2G. Nothing of this runs before the first paint, except the code of the page the app
opens on, which `prefetchFirstPage` (`main.tsx`) asks for as the app starts rather than once the
first render reaches it (the start page's, when the Overview's address opens one: see Layout and
customisation). The full-screen player's code (one key away anywhere, about 12 KB) is fetched as
soon as the window has loaded (`AppShell`): fetched on the first F instead, the window would turn
solid for full screen before the player could draw. What draws the words in its Lyrics and Both
views (`LyricsPanel`, about 5 KB) comes with it only when F will open one of those views, or else
once the player is open (`fullScreen` in `routes.ts`). Dialogs any page can open (the details sheet,
"Add to playlist", the Queue window, the device picker, "Sign in again", the keyboard shortcuts and
the preview player: `dialogs` in `routes.ts`, with the Queue side panel), the right-click menu and the
developer log's panel load the first time they open (`useOnDemand` in `lib/onDemand.ts`), or with the likely next
pages once idle; one whose code can't be fetched says so with Try again (`couldNotOpen`), as do the
full-screen player (the app stays on screen until its code is here: an error in the shell itself
would take the player bar with it), its lyrics (the player shows the cover instead) and the
background tint, whose maths is fetched again once back online. Start-up code that only a session
change needs stays out of it too: such modules follow the auth store themselves (see the session
boundary above), and the kept playlists' cache is fetched only when there is something to empty.

### Sign-in (OAuth Authorization Code + PKCE)

`spotify/auth.ts` owns the session in a Zustand store (`signed-out`, `signed-in`, `demo`).

- **Web:** a random `state` and PKCE verifier are saved (`ss.auth.pending`, expires after
  10 minutes), the browser goes to Spotify's authorize page, and `/callback` completes the login.
- **Desktop:** the WebView's origin can't be a redirect URI, so the UI asks Rust to listen on
  `127.0.0.1:43821` (`oauth_listen` with the expected `state`), opens the consent page in the
  user's normal browser, and waits for the `oauth-callback` event. The listener only accepts
  `GET /callback` with the matching `state` and a loopback `Host` header (anti DNS-rebinding),
  answers anything else with an error page and keeps waiting, closes after the first genuine
  callback, and times out after five minutes. It reads one request per connection, its headers
  capped at 8 KB and 10 s and never its body, so slow or oversized requests can't stall or
  crash it. A sign-in started while one is pending reuses the listener with the new `state` and
  five minutes from then. If no browser opens, the UI shows the link to copy. The wait is
  `signingIn` in the store, beside the status: signed in or in the demo, the app goes on as it is
  until the new sign-in completes, with the wait (or why it failed) in a dialog
  (`ConsentDialog.tsx`), so cancelling leaves everything where it was. Only then does a new session
  begin. A session that expires during the wait ends as usual, and the wait goes on over the landing
  page.
- **A wrong Client ID** never comes back: Spotify shows *INVALID_CLIENT* on its own page. So the
  landing page shows the ID in use (masked, `maskClientId`) with **Change**, the desktop wait
  offers **Wrong Client ID?** (cancels and opens `/setup`) next to Cancel, and a failed sign-in
  (`signInFailed` in the store, unless Spotify's sign-in service failed or couldn't be reached, or
  the desktop listener couldn't start: `mayBeClientId`) or a browser sign-in still pending on return (`hasAbandonedSignIn`) offers
  **Check your Client ID** with the redirect URI to compare
  (`components/auth/`). `/setup` is public, so it is where the ID is fixed: it opens with the
  saved ID selected (`state.editClientId`) and can clear it. A failed or cancelled desktop sign-in
  removes its pending login.
- **The page asked for** while signed out (or on screen as the session expired) opens once signed in
  (`spotify/askedPage.ts`). `RequireSession` sends it along to the landing page in `state.from`, which
  links to `/setup` and back pass on; the browser's sign-in saves it as `page` in the pending login, for
  `/callback`. `pageAddress` checks it each time it's read: a path, search and hash of this app only,
  never `//host` or `/callback`. After the user's own sign-out, or one in another tab, nothing is kept
  (`keepPage` in the store), nor from the demo, whose playlists an account doesn't have. A desktop
  sign-in begun inside the app stays on the page on screen.
- `completeLogin` trusts nothing in the callback URL until its `state` matches the pending login,
  maps OAuth error codes to fixed messages (attacker text is never shown), and exchanges the code
  with the verifier. There is no client secret anywhere.
- Tokens live in `localStorage` (`ss.auth`), with the Client ID that issued them: refreshes use
  that one, so saving another ID to sign in with leaves the current sign-in working until the new
  one completes. `getAccessToken` refreshes a minute before expiry,
  shares one refresh between concurrent callers, and a **session epoch** discards refreshes (and
  other async work, which reads it with `currentSession()`) that started before a sign-out or
  account switch. A rejected refresh (400/401) signs the user out with a message, unless another
  tab has already refreshed the same sign-in (Spotify rotates refresh tokens), or is doing so (a Web
  Lock, `ss.auth-refresh`, says until when to wait, 20 s at most): then its tokens are used. A refresh that can't reach Spotify, or that Spotify fails (5xx, 429), keeps the sign-in: the
  old token is used until it expires, and Spotify is asked again every few seconds at most, not once per request. On
  desktop the tokens are also kept outside the WebView (see **Saved state** under Desktop shell).
- **Tabs follow each other** (`followStoredSession`, on `storage` events for `ss.auth` and
  `ss.demo`): a sign-out, a sign-in as someone else or the demo in one tab becomes a new session in
  the others; the same sign-in refreshed elsewhere (same `login` id in the tokens) only swaps the
  tokens. Without this, a tab left open would write its tokens back after a sign-out elsewhere.

### Spotify API client and query layer

- `spotify/client.ts` is a small `fetch` wrapper: bearer token, one forced refresh on 401,
  retries for network errors and 5xx on GETs, a 20 s deadline per request (token requests too: one
  lost on a dropped connection would otherwise stall every request waiting for it), and typed error
  codes (`premium_required`, `no_active_device`, `rate_limited`, `restricted`, `bad_request`, ...)
  that `lib/errors.ts` turns into plain words (Spotify's own wording stays in the developer log).
  A token Spotify refuses is renewed once for all the requests refused with it, and one just renewed
  isn't renewed again within a minute. Retries wait a random part more, so they don't all come back
  at once. A request belongs to the session it started in (`RequestOptions.session`,
  by default `currentSession()`): its retries, and the pages and batches that share it, never go out
  after a sign-out or account switch (they fail as `AuthError("cancelled")`, which the UI ignores).
  A GET answered with text where JSON belongs (a Wi-Fi sign-in page, JSON cut off) is retried and
  then counts as offline, rather than read as an empty list. `collectPages` (`spotify/paging.ts`) reads the first page,
  then, given a total and `concurrency`, asks for the rest by offset a few pages at a time (3 in
  `endpoints.ts`), adding them in order as they arrive so long lists render as they load; one page
  failing stops the rest, and a list cut short is never returned as whole. In demo mode every call
  is answered by `spotify/demo/api.ts` instead.
- **Pacing** (`spotify/pace.ts`): every request takes a turn before it goes out, by its `urgency`:
  `now` (player commands and polls: always goes), `page` (the default: what the page on screen shows),
  `bulk` (the rest of a long list) and `background` (pictures, New releases). Each kind but `now` goes only while
  fewer than its share of requests went out in the last 30 s and are unanswered (`ROOM`), so there's
  always room for what people wait for; the last quarter of `bulk`'s and `background`'s is spread
  evenly. A turn waited for is given up with its `signal`.
  - **A 429** holds every request of the session, since Spotify limits the app as a whole: for its
    `Retry-After` (seconds or a date), or 1 s, 2 s, 4 s... when it can't be read (CORS). Then one
    request finds out whether it's over before the others follow (a press doesn't wait for a page's
    to do so), and for ten minutes far fewer go
    (`careful` in `ROOM`: 60 of a long list's in 30 s instead of 160). From 3 s up a toast says so (`useRateLimitNotice` in `AppShell.tsx`).
  - **Past 30 s**, or when the quota is used up, requests fail at once (`retryAfter`; from a minute up
    the message says how long) and one goes out every five minutes at most. That is kept in
    `ss.rate-limit` for the sign-in it was given to, so a reload or another tab doesn't ask again (once
    the five minutes are over, one request finds out before the others go).
  - One kind of request can go on being refused while the rest are accepted: it gives up after six 429s.
  - **What failed loads again by itself** (`spotify/again.ts`), at most once a minute, and when the
    browser is back online: the queries on screen, unless Spotify meant its refusal (400, 403, 404), the
    picture look-ups, and pictures that failed (`Artwork`). `answeredAgain()`
    says when: a request accepted after a 429, or a look at the player answered after one that failed,
    since the browser often doesn't notice that a router, a VPN or Spotify was down.
- `spotify/endpoints.ts` has one function per endpoint and returns **domain types** via
  `spotify/normalize.ts`, which tolerates missing fields and both pre- and post-2026 response
  shapes. Components never read raw Spotify JSON.
- `spotify/queries.ts` wraps endpoints in TanStack Query hooks. Keys are scoped by session
  (`demo` / `user`), queries are enabled only with a session, data is fresh for 5 minutes, there is
  no refetch on focus, and only a failure that isn't an HTTP refusal (a lost or timed-out
  connection, text where JSON belongs, the accounts service failing) is retried, once: the client
  has already retried reads that met server errors and waited out what Spotify asked. Queries run even when the browser reports
  being offline (`networkMode: "always"`: the demo needs no network, and a real request fails as
  "You're offline" instead of waiting), and failed ones load again on reconnect. The online state
  starts from `navigator.onLine` (TanStack assumes online and only follows events afterwards, so
  a PC still connecting after boot never reloaded what failed). What hardly changes is kept between
  starts too (`kept` and `GOOD_FOR`, below).

### Demo mode

`enterDemo()` sets `ss.demo`. `spotify/demo/data.ts` is a deterministic fictional catalogue in raw
Spotify JSON with generated SVG artwork (no copyrighted content), and `spotify/demo/api.ts` answers
the same paths as the real API, including a simulated player, so the real normalisers and UI code
run unchanged. `history/demo.ts` generates about three years of realistic plays,
`lyrics/demo.ts` supplies original lyrics in every lyrics state. Demo data stays in IndexedDB even
on desktop and never touches the SQLite database. Any new endpoint the UI uses needs a demo answer.

### Listening history

- **Dataset** (`history/dataset.ts`): plays stored column-wise (`Float64Array` end times,
  `Uint32Array` ms played and track index, `Uint8Array` flags, platform and country) with interned
  string tables for tracks, artists, albums, platforms and countries, sorted by time. About
  19 bytes per play; 200k plays are a few MB and full-history analytics take milliseconds. Flags:
  skipped, shuffle, offline, incognito, estimated length (recorded plays), played to the end.
  Podcasts and audiobooks are kept apart (per show) so they never skew music stats.
- **Store** (`history/store.ts`): the active account's dataset. `load()` returns the in-flight load;
  every write goes through `mutate()`, which serialises writes, applies them to the latest dataset
  and refuses to commit if the session changed; `reset()` bumps an epoch and terminates a running
  import worker. If storage can't be read at all, saving stops rather than risk overwriting it. A
  save is refused if storage no longer holds what it was computed from (`HistoryChangedError`):
  on the web another tab saved since; on desktop the database answers `"history_changed"` (a save
  that went through but reported an error would otherwise be stored twice). `mutate()` then starts
  again from what storage holds, so a tab opened before an import can't undo it. On the web a
  save or an erase tells the other tabs (`BroadcastChannel`), which show what storage holds now.
- **Storage** (`history/storage.ts`): on the web (and for the demo everywhere) one IndexedDB record per
  account. On desktop, the SQLite database owned by Rust (`history/sqlite.ts` ↔
  `src-tauri/src/history.rs`; `storage.ts` loads that code only there): `history_load` returns the
  whole history as one binary blob ("SSH1" header, JSON string tables, then 8-byte-aligned
  columns; see `docs/DATABASE.md`) that is decoded straight into typed arrays; saves send only the plays that changed (`history/diff.ts`),
  with `expect: { plays, updatedAt }` of the history they were computed from. A whole history (a
  first save, or after a failed one) goes in 50k-row parts: all but the last to `history_stage`,
  which writes only the connection's TEMP database, and the last `history_apply` with
  `staged: { id, plays }` swaps everything in one transaction, refused if a part is missing, so a
  kill between parts leaves the previous history whole. History left in IndexedDB by older desktop
  versions moves into the database on first load.
- **Rust side**: one connection behind a mutex, opened lazily in the app data folder, WAL mode,
  every save in one transaction, inputs validated (dates, lengths, text clipped to 300 bytes),
  schema migrations in a transaction, files from a newer schema refused untouched (their `-wal`
  too), a `-wal` beside a missing or empty database refused rather than deleted by SQLite, unused
  songs removed, and all work on a blocking worker thread so the window never freezes. A file
  deleted or replaced while open (macOS, Linux; Windows refuses both) is written back or picked
  up, a read-only file is reopened once it is writable again, and the log is cut back to 16 MB
  after checkpoints (`journal_size_limit`). Erasing compacts the file and empties the
  write-ahead log, and quitting closes the database, which folds the log into the file.
- **Import** (`history/import.worker.ts`, `zip.ts`, `parse.ts`): Spotify's Extended streaming history,
  Account data and video history, from JSON or zip, parsed in a Web Worker one zip entry at a time
  with size caps (zip-bomb safe) and count caps (a zip's directory can claim billions of entries;
  `importLimits.ts`), type-checked field by field, de-duplicated against existing plays
  (`datasetBuilder.ts`: an exported play replaces the recorded one, and an extended-history play the
  same play from Account data, whichever was imported first; one import reads extended files first).
  A song is found by
  name and artist, and by its Spotify link too: an export gives a compilation's songs the album's
  artist, the Web API their own. A song played again is never taken for a duplicate: two
  extended-history plays are the same only if they ended in the same second (and neither is a skip
  within a second of starting), two from Account data if the minute and the time played agree and
  one file doesn't list both. `duplicates.test.ts` checks the rules against random listening. One
  unreadable file never stops the others. The same pass reads what else Account data holds (below);
  files with no plays leave the history as it is (`dataset: null`). The import and what it did live
  in `history/importJob.ts`, not in the page, so it goes on (and says how it ended) while other
  pages are open. Files added while it runs are read after its own, and its results count them all.
  Deleting the history (`deleteHistory`) stops it, so no plays come back. In the browser an import ends by asking it to keep the history when the disk
  fills up (`navigator.storage.persist()`), never for the demo. Files can be dropped
  anywhere on the page, folders too (`droppedFiles.ts`), whose names go with their files' to the worker.
- **Sync** (`history/sync.ts`): Spotify only shares the last 50 plays, so `AppShell` saves
  "recently played" on start-up, when the window becomes visible, every 10 minutes (also hidden or
  in the tray) and 45 s after each song change. Each answer also refreshes the lists on screen
  (`showRecentlyPlayed`), and the page and the sync asking at the same moment share one
  (`askRecentlyPlayed`).

### What else an Account data export holds

Optional, and apart from the history: an import *offers* the parts it found (`found` in the
worker's answer and in `useImportJob`), and only what the user chooses is kept, on this device, per
account (`accountData/store.ts`: `useKeptData()`, `keepParts`, `removeParts`). Nothing of it loads
at start-up.

- **Files** (`accountData/files.ts`, `reader.ts`): Spotify documents none, so a file goes by its name (suffixes,
  copies and case aside), a loose one with another name by its shape where nothing else has it, and
  a part by the keys it is known to have had. Taste profiles, prompts, voice input and podcast
  interactivity, whose shapes nobody has written down, are searched for text under likely keys and
  the time beside it. What doesn't fit, a file's one list too, is reported (`FoundData.unread`),
  never guessed at.
- **Links and albums**: the plays of Account data have neither, so the import takes them from the
  export's own library and playlists (`fillIn` in `history/datasetBuilder.ts`), whichever parts are
  kept, and songs get their covers without a search. They can be another release's: the first
  extended-history play of a song says which it was.
- **Private files are never opened**, not even to look at (`privateKind`, by name, in doubt too):
  payments, addresses and family plans, identity, messages, support, location, Spotify for Artists.
  Of `Userdata.json` and `UserAttributes.json` only the day the account was made is taken, of
  `Follow.json` only counts.
- **Checks** (`parts.ts`): `sanitizeParts` runs on what the worker found and on what storage holds,
  and gives back the same when run again. `mergePart` puts a later import into what is kept;
  `joinOffers` puts it into an offer still waiting, whose playlists it adds to (an export's files can
  come one by one).
- **Where it shows**, and only where its part is kept (without any, the tab's code isn't fetched):
  Insights' **Spotify data** tab (`/insights?tab=export`, `components/insights/ExportInsights.tsx`),
  the terms searched for most under the empty Search box (`components/search/PastSearches.tsx`), a
  line on an artist's page (`components/history/ArtistNote.tsx`) and the widget "Saved, never
  played". The figures are pure functions in `accountData/insights.ts`, in deferred renders.
  `coverageOf` says what the history can answer for, and copy claims no more than that. Only an
  extended history can say "never played": Account data covers a year, so there the page says since
  when; `gap` says that months are missing between an extended history and later Account data. The time
  runs from the first imported play to the last, since the plays Statsify saves itself miss most of
  what happens on other devices: with an import over a month old, "the past year" is the year to its
  end. A saved song is matched by link, then by name whatever the release adds to it ("feat.",
  "Remastered"). A top song or artist that came as a link alone is named by the history, else by
  `useLinkNames` (`media/art.ts`), which names songs, artists and albums. Copy says what a thing is,
  not what Spotify calls its file ("Marquee", "inferences").
- **Codes never show.** Recent Wrapped files give genres as `spotify:concept:` codes that nothing
  public can name: `label` in `parts.ts` drops them, and the tab shows the genres of that year's top 20
  artists, saying so (`useArtistGenres`). `adInterests.ts` puts Spotify's advertising names
  ("Interest | Music | Rock | Rock(1P)") in words under a few headings and only counts those that
  are codes. The widest and freshest figures come first on the tab: Sound Capsule, then Wrapped.
- **Storage** (`accountData/storage.ts`): IndexedDB (`ss.account-data`) in the browser and for the
  demo; on the desktop a table in the history database (`src-tauri/src/account_data.rs`), made by the
  first save **without** raising `SCHEMA_VERSION`, since older versions refuse a file with a newer
  one but ignore a table they don't know. Each change reads, changes and writes in one step.
  Erasing the history and erasing this never touch each other ("Sign out and erase data" does both).
- **On the Import page** (`components/accountData/`): the parts found wait in memory, with what the
  user unticked, until some are kept (`keepFound`) or none, or the session ends; leaving the page or
  a later import doesn't drop them. "Kept from your export" lists what `useKeptData()` has, with
  Remove for each. `partText.ts` has the parts' names, figures and explanations. An export carries no
  date to compare, so the offer names the parts that replace what is kept (`replacing`) and leaves it
  to the user whether this one is newer; keep each part's `again` in step with `mergePart`.

### Analytics

`analytics/` is pure functions over a dataset or over top lists, with tests. A **stream** is a play
of 30 s or more (Spotify's threshold), and "plays" in the interface are every play, short ones
included. The `plays` that `history.ts` gives per period, heatmap square, device, country, year and
session are streams, and shown as such; "Played just once" means exactly one stream. A figure has one
name and one icon wherever it shows, from `FIGURE` (`components/charts/figures.tsx`): spread it into
its tile. Songs are counted as "songs"; "Top tracks" stays the name of Spotify's list. A tile alone
says "5 d 14 h" (`formatListening`); the rows of one list or table all say hours once its longest
would be in days (`listeningFormat`).
Days and hours are bucketed in the user's local time zone, DST-safe, and the cached columns are
kept per dataset **and** time zone, so a laptop that changes zone re-buckets. A "last N days"
calendar runs to today, and Overview and Insights move their periods on when the date changes
(`useDailyNow`), since they can stay open for days in the tray. `history.ts` (lifetime totals, streaks, heatmaps, sessions, discovery, records),
`streams.ts` (preset and custom periods with buckets that always cover the whole window),
`entities.ts` (song/artist/album rankings and detail numbers; albums keyed by album and artist),
`topLists.ts` (insights from Spotify's top lists that need no import; fields Spotify removed yield
`null` and the UI explains why). Heavy views compute in deferred renders and mark themselves
`aria-busy` meanwhile: Insights and Streams defer the dataset as well as the period, since each play
saved makes a new one.

The pages that show the history (Streams, All time, Insights, Import, Recently played's saved log)
ask `useHistoryPhase()` (`components/history/`) whether it is open yet: it is kept per account, so
it opens once Spotify has said who is signed in, or at once with the account this sign-in had last
time (`useAccountId()` in `spotify/queries.ts`: `/me` answered in the current session is saved with
the tokens as `account`), so a PC that starts before its network does still opens its history and
folders. When neither is known and that request fails, they show the error with a retry rather than
loading for ever. Until it has opened nothing claims there is no history (no "import your history"
yet). While it loads they show `HistorySkeleton` (the saved log, rows): the stat tiles and first
chart they open with, saying after 8 s that opening is taking longer than usual. When the database
can't be opened (locked, damaged, from a newer version) the phase is `unavailable` and they show
`HistoryUnavailable` (why, and Try again), never the import nudge. So does a history in the browser that
this version can't read (`UnreadableHistoryError`: damaged, or from a newer one): it's kept as it is, and
the Import page offers Delete history with it; the demo's is made again. A save the database refused says
so ("Couldn't save new plays: …"), not that Spotify couldn't be reached.

**Names, dates and figures lead somewhere**, the same way in every list. A row from the history opens
the details sheet (`openEntity`), and so does a song's title in a list of Spotify's (`openTrackStats`),
where its artists and album open their pages and its number plays it (on touch, where nothing hovers, its
cover too, with a play mark in its corner), as does Play, first in its ⋯ menu. An album's card or row opens the
album, and its artists' names (`ArtistNames`) open theirs. A date leads to that day on
Streams (`playsLink`), a listening time or a number of streams to the plays it adds up
there (`playsLead`), and a tile or record to what it names (`lead`, `ui/Lead.tsx`: the whole card
presses its words, and a chevron tells it from one that only shows a figure). The sheet leads back to
the music: play, queue, the pages and the days.

**The search starts with one best match** (`components/search/pickBest.ts`, `BestMatch.tsx`): the artist,
album or playlist called what was typed, or whose name starts with it, else a song. Its box is as tall
whatever it shows, and while Spotify is still searching: what's below never moves. Before Spotify answers,
and when it can't be asked, it shows only one of the user's own called exactly that, and once shown it stays
for that search. Then come five of the user's own songs (Show all has the rest) and Spotify's, without those
already above.

**The search finds the app itself too** (`components/search/places.ts`, loaded with the Search page):
pages, lists and charts with an address of their own, settings and the website's help, by name or by
other words for them, and the folders beside your playlists. A place that shows only what an export
brings (`needs`) leads to Import while there is none, and says so. A link to a setting puts focus on its
name (`useLinkedSetting`).

**Charts** (`components/charts/`): `ChartFrame` is the card with the "Table" twin; `AreaChart`,
`ColumnChart`, `BarList`, `SplitBar`, `Meter` and the heatmaps (`Heatmaps.tsx`) draw in the theme's
chart and heat tokens. The area and column charts take focus and follow the arrow keys, and say what
they pick through `ChartStatus`, a live region beside the chart (an image's contents are never read
out). A column chart labels only as many columns as fit on one line each (`labelStep` in
`scale.ts`), writes each value above its column where there are twelve or fewer and they fit
(`formatShort`: the figure without its words), else one line at the highest with its value, and says
"so far" under a period that isn't over (`Column.soFar`); axes over months label them `Oct ’23`
(`monthTick`), because `Oct 23` is how a day axis reads. `BarList` measures bars against the longest
(`max` to set another scale), draws a track only for shares of a whole (`max={1}`, as `Meter` does),
since a full track reads as 100 %, and takes `ranked={false}` for lists that aren't rankings. The
heatmaps keep the cell the arrow keys reach in view, and the calendar opens on its latest weeks
where it scrolls sideways. A `StatTile` sizes its words by its own width (it is a container), since
two share a row from a 320 px phone up.

### Player

- `player/store.ts` is the remote control: playback state, devices, queue and the actions (play,
  pause, next, previous, seek, shuffle, repeat, volume, transfer, play a list). Music always plays
  in a Spotify app (Spotify Connect), never in Statsify. `usePlaybackPolling` (`player/polling.ts`,
  mounted once in the app shell) polls every 5 s while visible, 3 s while lyrics are on screen and
  playing, 30 s when hidden, plus once right when the song should end and once whenever the window
  hides or shows; a routine poll is skipped while one is still out, and progress is interpolated in between. Views select only what they show (the
  shell's `BackgroundWork` takes each poll; the shell itself doesn't re-render for it), and the
  time on show ticks on the second's boundary (`useProgressTick`) and holds rather than step back
  for a poll less than a second behind (`shownProgress`, `HOLD_MS`; lyrics use `liveProgress`). After a local change, older polls are ignored, so is one answered while a command is still on
  its way (`commandOut`: it may predate it), and after a seek,
  polls still reporting the old position are ignored for 3 s. Likewise what a press changed (play or
  pause, shuffle, repeat, volume) stays on show for 3 s after Spotify took it. Play/Pause, Next or
  Previous acting on a snapshot over 10 s old (the tray, a window left hidden, a computer that slept)
  looks again first, waiting at most
  1.5 s; presses made meanwhile wait for that look too and follow in order (`ready`). Shuffle-playing a list while what's playing refuses shuffle (a podcast) plays the list
  first and shuffles it after. Previous pressed before a poll has shown the song a skip went to
  goes back a song (the position on show is the old song's). Commands go out in the order they were
  pressed, each after Spotify's answer to the one before (`inTurn` in `player/commandOrder.ts`), so
  the last press is what Spotify is left with. One unanswered for 3 s (`TURN_MS`) stops holding up
  the rest and the polls, unless it is waiting out a rate limit and hasn't gone out yet. Of several
  Play/Pause presses, seeks, songs chosen and so on still waiting, only the last goes out; Next and
  Previous go out together, and volume and repeat wait for nothing but themselves. A new command
  needs its kind there (`pressed`), and a retry on another device takes one turn with the move
  there. A failed look at the player is kept (`error`), so Now Playing, the Lyrics page, the
  full-screen player and the queue show it with Try again, and the Overview's card and the player
  bar say so, rather than "Nothing is playing"; and Play pressed then leaves alone music it finds
  playing. Controls Spotify stops allowing are `aria-disabled`, not `disabled`, so a focused one
  keeps focus.
- Spotify's `actions.disallows` becomes `PlaybackState.disallows`; `canControl(state, action)`
  greys out what it would refuse (skipping in an ad, shuffle on a podcast), and a restricted
  device shows one notice instead of an error per press. Previous starts the song again past 3 s
  in, or when there's no song before it (Spotify refuses a skip back from a playlist's first song,
  and a refusal it didn't announce is answered the same way). A refused shuffle, repeat, volume or
  seek is taken back. A press lost on a connection that is back at once says so in a toast: the
  offline notice goes with the next answer. Moving playback to another device keeps it playing or
  paused, as Spotify's own device picker does.
- **A press that starts a song is answered at once** (`starting` in the store, `begin`). A song that is
  known shows before Spotify answers, its time held at 0:00 until then (a `fetchedAt` to come): the one
  chosen in a list (`playTracks`, or `playContext` with `song`), and the one after it on Next, when the
  queue on hand can say (`nextSong` in `player/queue.ts`: under a minute old, in step with the song on
  show, nothing reordered since; it's never asked for) and the song on show is known to be the one
  playing (not just after Previous). For 1.6 s after a list, shuffle or repeat that queue can still be the
  one from before, unless it is about the song on show, which the list brought (`queueSettled`). A refusal
  takes back its own song only (`shownBy`), and the one a Next pressed since counted on. Otherwise the
  control pressed shows a turning ring and `aria-busy`, and stays in use, until a look at the player says
  what plays: the player's own buttons go by `starting.by`, any other button uses `usePressed` or
  `PlayButton`. Whatever was shown, that look has the last word, except that for 3 s
  one naming a song just left is dropped (`jumpedFrom`). The song is announced once it plays. What has to
  wait for Spotify's word asks `songAwaited()` (resuming) or `starting.song` (Up next, and the heart,
  which meanwhile shows what is known).
- **Up next and the queue** (`player/queue.ts`, `components/player/UpNext.tsx`, `QueueContents.tsx`):
  `UpNext` lists Spotify's queue (`GET /me/player/queue`: songs added with "Add to queue" first,
  then the rest of the playlist or album, 20 at most). The store asks for it again (`queueChanged`)
  when a look at the player shows another song, list, shuffle or repeat, or the song starting over,
  and once more 1.6 s after changing the list, shuffle or repeat itself, which can take that long;
  it's also asked for every 30 s while it shows and music plays (songs queued on another device),
  and never while the window is hidden. A look that fails leaves the list of the song playing on
  show; for another song it's an error with Try again. The API marks no song as queued by hand and
  can't remove or move one. `player/queue.ts` holds what Statsify knows beyond Spotify's answers:
  - A song just added can be missing from the next ones: `untilAdded` looks again until it's there.
  - Just after a song change the answer still follows the song before: Up next shows what comes
    after the new song in it (`placeOf`) and asks again once a second until it's in step; after
    five answers (`CATCH_UP_TRIES`) the list shows as it is.
  - With repeat off, Spotify can fill a short answer by going round the list again: `endWithList`
    ends Up next at the last song where the list's order is known. An album's is looked up once
    when the answer goes round it (`goesRound`).
- **Playing from the queue** (`playFromQueue`): the Web API has no "skip to", so it sends one Next
  per song before the one chosen, one at a time, shows that song at once and drops polls until the
  skips are done; what comes after it plays on. `skipsTo` counts them on a list Spotify gave within
  the last second, or asks for a new one, and allows for one that is a song behind. Right after
  Next or Previous it waits for that press and always asks: the song and list on show may be the
  ones left. A song that has left the queue says so. Paused music starts. Meanwhile another choice
  from Up next is ignored; Next, Previous, a seek, adding to the queue and shuffling wait for the
  jump; playing another list stops the skips still to go (`readyForList`).
- **Up next's rows**: a tap anywhere on one, its title included, plays it (`tapToPlay`; its links,
  buttons and open menu keep their own jobs), and its Play button ignores the second click of a
  double-click. `PlayingFrom` names the context (a playlist of the user's, Liked Songs, the album or
  artist) without asking Spotify. "Add to queue" says so at once, and says why instead if Spotify
  refuses. In an album's ⋯ menu it adds the songs one by one (50 at most: each is a request). Up next can
  be saved as a private playlist. The demo shuffles a list once when shuffle is turned on, so its queue
  shows what Next plays.
- **Where the queue shows** (`player/queueView.ts`): docked on the right (`QueuePanel.tsx`, an
  `<aside>` beside the page in `AppShell`), the default, or in a window over it (`QueueDialog.tsx`,
  with the player's controls, which the panel leaves to the bar under it). `queueView` in the
  settings is the choice, `queueOpen` whether the panel is open; each header has a button to the
  other. A window under 80 rem wide has no room for the panel and always uses the dialog, as phones
  do from Now Playing's Queue button. The player bar's Queue button and `Q` go through `toggleQueue`.
  Both load on first open. The panel's place is there before its code, `--queue-w` keeps toasts and
  the preview clear of it, and Now Playing leaves out its Up next card beside it.
- `player/autostart.ts` (desktop): when a "play something" action finds no device, start Spotify
  hidden (`spotify_launch_hidden`), poll devices every second for up to 25 s (each request raced
  against the deadline), then move playback there. Presses during the wait share it; Spotify isn't
  started again within 30 s; a new session never joins an old wait. Pause, volume and seek never
  start Spotify. The Rust side never starts a second copy, takes no input from the UI and detaches
  the process (own process group, AppImage variables removed on Linux).
- `player/resume.ts`: positions of songs that stopped part-way (20 s from either end, kept two
  weeks) are restored with a "Start over" toast; Play with nothing loaded continues the last song.
- `player/preview.ts`: 30-second previews via `preview_url` when present, otherwise Spotify's
  embed player. `player/webPlayer.ts`: the optional Web Playback SDK (browser only in practice; it
  needs Widevine, which desktop WebViews lack).

### Lyrics

`lyrics/useLyrics.ts` looks up the playing track (when lyrics are on), caches the answer in
IndexedDB (found: 30 days, not found: 3 days) and lays it out on the track's timeline.
`hasWords` / `useShowWords` say whether a view has words to lay out; the full-screen player's
Lyrics and Both views show the cover with a `LyricsNotice` (why, and a way out) when it doesn't,
keeping the last answer while the next song's lyrics load so the layout doesn't jump. The player
looks the lyrics up in every view, but what draws them (`LyricsPanel`, the clock, the songs' nudges)
is fetched apart from it: until it's here those views show `LyricsSkeleton`, as they do while the
lyrics themselves load.
`lrclib.ts` asks LRCLIB `/api/get` with title, artist, album and duration, then with a cleaned
title, then `/api/search` picking the closest length; only song metadata is sent (no cookies, no
Authorization header) and responses are size-capped and type-checked. `timeline.ts` and
`lyricsfile.ts` parse LRC (line timing, enhanced word tags) and LRCLIB's word-timed Lyricsfile
YAML with linear-time parsers and limits; without word timing, words are spread across the line.
`clock.ts` follows the player position every animation frame, eases out poll jitter and snaps on
seeks; the views touch only the current word per frame (a CSS variable and a data attribute).
Timing = the default for all songs (`lyricsOffsetMs` in settings) + the song's own nudge
(`lyrics/offsets.ts`, `ss.lyrics-offsets`, keyed by track id like the clock, 500 songs kept).

### Visuals

`visuals/palette.ts` draws the artwork into a tiny canvas, bins the pixels and picks prominent
distinct colours, toned for readable text (dark behind light text, pale behind dark).
`useArtworkPaletteState` gives none while the artwork gives no colours (nothing playing, a first cover still
being read, one that can't be read) and keeps the previous cover's colours while the next loads; a
cover read before is known on the first render, and a failed read is tried again by the next view
that asks. `useAlbumColors` puts the logo greens in that gap, for the views where
colour is the point (full-screen player, opaque waves), except while a first cover is still being
read or the player hasn't answered yet (`waiting`): those views show no waves until the colours are
known and then fade them in, so the greens never glide into the cover's colours. `AlbumWaves.tsx`
renders a domain-warped, lit wave field in WebGL at a fraction of the resolution, at most 24 fps
(asleep on a timer between frames, not woken by every animation frame), paused when hidden, still
for reduced motion or performance mode, with a CSS gradient fallback; its canvas keeps an alpha
channel, so the compositor still draws the theme's canvas under it and a missing frame is never a
hole through a solid window to the desktop. `AlbumBackdrop.tsx` puts the colours behind the app
(full screen, always, or never; never in High contrast). Whether it shows is `backdropShown`
(`backdrop.ts`): see-through, "Album colours when see-through" decides; otherwise the opaque choice
does, whatever the transparency setting, so a full-screen desktop window (never see-through,
`useSeeThrough`) gets the user's album background rather than a bare theme canvas, from the frame
the page turns solid, before the window grows (`enteringFullscreen` counts). It stays under the
full-screen player, still when opaque (the player's waves cover it), so the player never fades in
over a bare canvas while the app behind it is hidden. See-through, it is the theme's neutral canvas
at the chosen transparency with the waves mixed in as a 40 % tint (`backdrop.ts`), and only with
real artwork colours: no stand-in greens there, so the glass stays neutral without them (the tint
fades in and out). Text sits straight on the opaque waves, whose lit crests are far brighter than
the canvas, so it keeps its contrast through veils measured in pixels (`backgrounds.spec.ts`): the
canvas keeps 55 % over the backdrop (the waves start from a random phase, so it holds for the
brightest crests of any), the full-screen player has `.immersive-veil`, and subtle text takes the
muted colour on both, and on see-through glass, whose tint and the window's material lighten it
(`index.css`); a new view on the waves needs the same. A see-through window is the same glass
everywhere: the backdrop stays under the immersive player, which then draws no background of its
own; the Lyrics page drops its blurred artwork and shade; pages outside the app shell (landing,
set-up, callback) use the body as their glass (`index.css`). It is glass from the first frame
(`index.html` sets the level before the app's code runs) and holds still: the attributes and
variables `settings/apply.ts` writes, and the backdrop's `data-backdrop`, are set in layout effects,
in the same commit as the views that read the same state, so no frame shows them disagreeing (glass
on glass, or a solid slab), and nothing in the page follows window focus, moves or resizes
(`window-states.spec.ts`). `fullscreen.ts` handles window full screen (Tauri API on desktop,
Fullscreen API on the web) and the immersive player (cover, lyrics or both), a modal that keeps
focus inside and shows the player bar's banner (no device, no Premium, offline), which it covers.

**Covers that lean toward the pointer** (`components/media/tilt.ts`, `TiltCover.tsx`): the main
covers (Now Playing page and card, the full-screen Cover and Both views, album, playlist and
artist headers) turn a few degrees to face a mouse or pen, slide a few pixels toward it and catch
a sheen (`--tilt-sheen`); cards in grids lean less, listening on the whole card because its link
covers the artwork. `usePointerTilt` writes `--tilt-*` variables at most once per animation frame
(no React render, no pointer capture), measured against a box that doesn't move; the `tilt:`
variant in `styles/index.css` applies the transform only while the pointer is there, for a
hover-capable fine pointer, without reduced motion (system or app) or performance mode. At rest
there's no transform at all, so grids cost no extra compositing layers. Wrap new covers in
`TiltCover` (its class carries the artwork's rounding, which the sheen follows).

### Artwork, library shelf

`media/art.ts` fills in covers, artist photos and names for history items. Development Mode has no
batch look-ups, so each costs a request, and it makes as few as it can:

- **Only near the screen** (`media/nearScreen.ts`, one shared IntersectionObserver, 300 px ahead):
  `useArtNearScreen(subject)` gives `{ images, ref }`; put the `ref` on the row's `Artwork`
  (`EntityArt` does). For names and genres, `useNearScreen(true)` gives `{ ref, near }` for the list's
  element, and `near` goes to `useLinkNames(uris, near)` or `useArtistGenres(artists, seed, near)`.
  A row scrolled past before its turn is dropped from the queue.
- **From answers already here** first (`media/answers.ts`): the top lists, albums, playlists and
  artists in TanStack Query's cache. A long list of rows asks for the top songs or artists of the past
  year before looking them up one by one (`LONG_LIST`).
- Then one `/tracks/{id}`, `/artists/{id}` or `/albums/{id}` each, at `background` urgency. Songs on one
  album share its cover, and one look-up (`albumCover` in `analytics/entities.ts`).
- Kept in `ss.art` (`media/artCache.ts`): 2,500 songs, 1,500 artists and 500 albums, about a quarter of
  localStorage and 12 ms to write when full. Misses are tried again after a week.

An artist's page takes your most played songs' and albums' covers from the artist's releases, which
it loads anyway, and looks up only an album those don't list (`components/history/MostPlayed.tsx`).
Its other songs (`spotify/artistSongs.ts`) are those you've liked, from the copy of Liked Songs on
this device (never downloaded for it), and, with fewer than five of your own to show, up to ten that
one search finds (`artist:"Name"`, kept to that artist's id: namesakes match too).
**Playlists kept on this device** (`library/cache.ts`, loaders in `spotify/queries.ts`): the
user's playlists, each opened playlist and Liked Songs are kept in IndexedDB (`ss.library`), so
they open at once, after a restart too, while Spotify is asked whether they changed. A playlist is
checked by its `snapshot_id` (one details request; the songs are downloaded again only when it
differs), Liked Songs by its count and newest 50 songs, and the playlist list is downloaded again
in the background; anything is downloaded again after 7 days. Rows are stored compactly (each
artist and album once per list, the usual song links left out), and at most 25 lists or about
20 MB are kept, the least recently opened dropped first. One account at a time: another account's
lists go as soon as `/me` names the new one, and all of them when a signed-in session ends or the
user erases this device's data; the demo keeps nothing. Everything read back is checked, and a
damaged list is dropped and downloaded again. A 404 drops the playlist; offline or during a limit,
the kept copy shows with a note that it may be out of date (`KeptCopyNotice`). Adding a song, making
a playlist and liking update the kept copies, and a download that overlaps such a change starts
again, so a change is never undone by an older download.
**Answers kept with them**: top songs and artists (good for 3 hours), artists (a day), their albums
(3 hours), albums (a week), and saved albums and followed artists (always asked for again). `kept()`
in `queries.ts` answers from the copy, without a request while it's good for that long (`GOOD_FOR`);
an older one shows while Spotify is asked, and stays when that fails, unless it's over two weeks
old: pages say so with `KeptCopyNotice`, the Overview's widgets don't. A 404 drops it. They have a
count of their own (`LIMITS.answers`, 60), so they never push a playlist out, and go when the
playlists go.

`library/shelf.ts` stores the user's own playlist folders and up to four sidebar pins per account,
because the API doesn't expose Spotify's folders. Pins reorder by dragging (pointer events in
`components/layout/SidebarPins.tsx`, mouse and pen) or Alt + ↑ / ↓.

**Instant playlists** (`components/library/InstantPlaylist.tsx`): lists from the stats (Insights'
top tracks, forgotten favourites, most skipped, saved but not played; the song rankings on Streams
and All time) can be played (`playUris`, up to 100) or saved as a **private** playlist
(`createPlaylist` + `addPlaylistItems` in `spotify/endpoints.ts`, 100 per request, `/me/playlists`
and `/items` with legacy fallbacks). Saving needs the `playlist-modify-private` scope, and a list
already saved since the app opened asks before making a second one.

**Liking songs** (`library/liked.ts`, the heart in `components/library/LibraryActions.tsx`): a
heart in the player bar and on the Now Playing card and page, and "Save to / Remove from Liked
Songs" in every song's ⋯ menu (`components/media/useTrackMenuItems.tsx`). `saveToLibrary`,
`removeFromLibrary` and `libraryContains` in `spotify/endpoints.ts` use the February 2026 library
endpoint (`PUT` / `DELETE /me/library`, `GET /me/library/contains`; URIs in the query string, 40
per request). Whether a song is liked is a query per URI (`useIsLiked`, key
`[scope, "liked", uri]`), asked for the playing song and for a row only when its menu opens; idle
callers share one key, so a list makes no cache entry per row. A click shows the change at once;
one request at a time per song sends what's still wanted (like, unlike, like is one request), a
refusal rolls back with an error toast, and answers from an older session are dropped. The
Library's Liked songs list and count are updated in the cache rather than downloaded again.

**Adding to playlists** (`library/addToPlaylist.ts`, `components/library/AddToPlaylistDialog.tsx`,
one dialog in the app shell opened with `openAddToPlaylist` in `library/addToPlaylistStore.ts`, all
that start-up needs of it): "Add to playlist…" in the ⋯ menu
and next to the heart on Now Playing. It lists only the playlists Spotify accepts additions to
(your own and collaborative ones), with a filter past eight, and "New playlist" makes a private
one that starts with the song. Spotify keeps duplicates; when the song was added this session,
or is among the playlist's cached songs, the dialog asks before adding again, and it never downloads
a playlist just to check. Asked again before Spotify has answered, nothing is sent twice (`once`).
The cached playlist, its songs and the playlist list are updated in place.

**Permissions added later** (`spotify/consent.ts`, `components/auth/ConsentDialog.tsx`): sign-ins
from before a feature's scope was requested don't have it. `ensureScopes()` checks with
`hasScope()` before trying, and `isMissingScope()` recognises Spotify's 403 "Insufficient client
scope"; both open the one "Sign in again" prompt instead of an error (signing in again grants
every scope). Instant playlists, liking and adding all go through it; use it for any new scope.
Statsify only ever appends to existing playlists: it never removes, reorders or renames anything
in them, and never deletes a playlist.

### New releases

`/releases` (`pages/Releases.tsx`, `components/releases/`, G then N) shows the albums and singles
of the last 7, 14, 30 or 90 days from the user's artists, by week (from Monday), filtered by kind;
each card plays the album (`playContext`) and links its artists, and its date is a `<time>`.
`NewReleasesWidget` shows the newest few on the Overview, and `ReleasesBadge` (a nav
entry's `badge`) the count of releases new since the user last looked, as part of the link's name ("New
releases, 3 new"), a dot while the sidebar shows icons only. The code (`releases/`) loads with the
page, the widget, or two minutes after start-up (`releases/startupCheck.ts`, the only part start-up holds).

- **Artists** (`artists.ts`): the playlists kept on this device (`library/keptArtists.ts` reads the
  cache's database directly: no request), the user's own and collaborative playlists that aren't
  kept (at most 40, their first 200 songs, read again when the snapshot changes or weekly), the
  followed artists and the top artists over 6 months and a year (from TanStack Query's cache when
  there). One point a song, ten for following, five for a top artist; the top 150 are checked.
- **Requests** (`spotify/releaseEndpoints.ts`, apart from `endpoints.ts` so start-up doesn't
  carry them): one page each, `before` running right before it goes out. `getArtistLatest` asks
  `/artists/{id}/albums?include_groups=album,single&limit=10` (5 once 10 is refused) and, only when
  that page holds no single, there are more, and their `total` isn't what it was at the artist's
  last check, once more for singles.
- **Pacing** (`scan.ts`, tested with fake timers): one request at a time, at least a second
  apart, only while the window is visible, the client's retries of a failed one included
  (`beforeRetry`); at most 600 per account in any 24 hours (the times are
  kept, so reloads count). The cheap sources and their artists come first, so results show in
  seconds, then the playlists not read yet (each kept as it's read). One scan at a
  time across tabs (a Web Lock per account); a new session aborts it. The demo isn't paced: its
  answers cost nothing.
- **One check a day:** `status.startedAt` is when the check started; the artists checked since are
  done, whichever scans did them, and the next check is due a day after it. A 429 ends the scan
  (`retryRateLimit: false` makes the client fail at once instead of waiting itself) and doubles the
  time between requests (up to 8 times; halved after a check without a break). The check carries on
  by itself at `resumeAt`: after 5 minutes, then 30, then 2 hours (`BREAKS_MS`), or Spotify's
  Retry-After when that's longer, and after the third break the next day, with the artists it never
  got to first. Never ask again on a short timer: Retry-After usually can't be read (CORS), and
  asking only stretches the limit out. Three failures in a row, or nothing to go on, take the same
  breaks. Artists that failed one by one wait for Try again or the next day, and come last then.
- **When** (`isDue`): when the page or widget is on screen and a day has passed or a check cut short
  is due to carry on (a reload cut it short: at once); on Check now
  (everything again, a 15-minute cool-down; or the rest of a check cut short, once `pausedUntil`,
  Spotify's own wait of a minute or more, is over); on Try again; and in the background at an idle
  moment two minutes
  after start-up or a new session, then hourly, only for an account that has opened New releases
  (`ss.releases-seen` has it) and while "Check once a day" is on.
- **New** (`releases.ts`): an album or a single (EPs are singles), out by today, dated to the day
  or, for this month, to the month; no compilations or appearances; one of each by id, then by
  main artist, normalised name and kind; kept 120 days. A release is unseen when it was found after
  the account's `ss.releases-seen` time; on an artist's first check its releases count as found
  when they came out.
- **Storage** (`db.ts`): IndexedDB `ss.releases` (stores `artists`, `playlists`, `meta`), one account
  at a time (another account's use empties it first), everything read checked, nothing written
  once the session has ended; the demo keeps it in memory. It's deleted with the library cache
  (`clearLibraryCache`: a sign-in ending, Erase, Clear cache), and another account's goes when
  this session's account first uses the library cache (`claimReleases` in `library/cache.ts`), so
  one that an older Statsify's sign-out left behind doesn't wait for the next account to open the
  page. `ss.releases-seen` keeps only keys shaped like an account (`demo`, `user:<id>`).
- **Choices**: the period, kinds and the daily check are `releases` in `ss.layout`
  (`useReleasesPrefs` in `settings/pageOptions.ts`).

### Settings and theming

- `settings/store.ts`: one persisted Zustand store (`ss.settings`, versioned). Every field is
  validated on load by `sanitizeSettings` (storage may hold anything), and `migrateSettings`
  upgrades older versions.
- `settings/apply.ts` (and `applyColors.ts` for the colours) writes settings onto `<html>` as data attributes (`data-theme`,
  `data-scheme`, `data-accent`, `data-motion`, `data-transparent`, `data-glass` (frosted panels),
  `data-perf`, ...) and CSS variables (surface opacities from the transparency slider), before the
  paint (layout effects), the desktop window material (through `useWindowMaterial`, below), and
  the WebView zoom for interface size (Ctrl + / − / 0).
- **Window material** (Windows only; `visuals/windowMaterial.ts`, `src-tauri/src/window_material.rs`):
  Clear, Acrylic or Mica behind the see-through window. `materialFor` is a pure function of
  the settings: the chosen material whenever the window is see-through and performance mode is
  off. Focus, maximising, minimising and full screen (a solid page, `useSeeThrough`) never
  change it, and there is no plain-blur stand-in:
  Windows draws Mica and Acrylic flat and dark while a window's frame is inactive, so the shell's
  window subclass passes `WM_NCACTIVATE(FALSE)` on to tao and then has the frame drawn active
  again; the blur-behind accent lagged and flickered while windows moved on Windows 11 22H2+, and
  Tauri's `set_effects` stacked it under Acrylic. The controller (`createMaterialController`)
  sends one `window_set_material` per change, holds changes while the window moves, resizes or
  is minimised, and after a move, resize, scale change or regained focus settles (250 ms; 150 ms
  for focus) re-asserts the material once: the shell compares what DWM reports
  (`DWMWA_SYSTEMBACKDROP_TYPE`) and applies it again only if it differs. Full screen leaves the
  material set behind the solid page; `setWindowFullscreen` makes the page solid and waits for it
  to paint before the window grows (`enteringFullscreen`). Windows tints the material light or
  dark by the window's theme, which would follow Windows' own setting, so `apply.ts` sets it to
  the app's (`setWindowTheme`; `null` for the System theme): a dark theme on light Windows gets
  dark glass behind its light text. macOS draws its window frame by the same theme, so the Mac
  build sets it too (Linux doesn't). The Settings control shows only in the Windows build
  (`windowMaterialsAvailable`, from `TAURI_ENV_PLATFORM`).
- **Themes** are sets of CSS custom properties per `[data-theme]` in `styles/index.css`
  (Midnight, OLED, Forest, Light, High contrast; "system" resolves to Midnight or Light). Tailwind
  maps them to colour roles: `canvas`, `surface`, `surface-2/3`, `line`, `line-strong`, `fg`,
  `muted`, `subtle`, `accent`, `accent-hover`, `accent-ink`, `accent-text`, `accent-soft`,
  `danger`, `warning`, `chart`, `chart-muted`, `grid`.
- **Accent token engine** (`settings/accent.ts`): any colour (nine presets or a custom one)
  becomes every accent token (button fill and ink, accent text, glows, chart and heatmap colours)
  for the active theme. Lightness is adjusted in OKLCH (hue kept) until each token meets its WCAG
  target against that theme's surfaces (text ≥ 4.5:1, ink on accent and on chart bars ≥ 4.5:1,
  charts ≥ 3:1), or against the tinted ones (`accentTokens(hex, theme, table)`). `SURFACES` there
  and `TOKENS` in `tint.ts` repeat each theme's surfaces, text and track colours from `index.css`:
  keep them in step.
- **Colours** (`settings/colors.ts`, its own store `ss.colors`, so `ss.settings` keeps its version
  and an older Statsify keeps these for a newer one): where the accent comes from (your choice or
  the playing song's cover), a background tint (off, your colour or the album's, three strengths)
  and a chart colour of its own (`--chart-1`, `--chart-ink`, `--heat-1..5`). The defaults change
  nothing; Reset appearance (with Undo) resets them too, with what Settings › Appearance holds and nothing else
  (`APPEARANCE` in `store.ts`: a new appearance setting goes in it).
  - **Tint** (`settings/tint.ts`, fetched only while a tint is on): each surface keeps its OKLab
    lightness and takes chroma 0.012, 0.022 or 0.032 at the tint's hue (the canvas, panels,
    borders and Light's dark tooltip), lowered until muted text ≥ 7:1 (6.5:1 on Light's third
    surface, 6.7:1 untinted), subtle text ≥ 4.5:1, the slider track ≥ 3:1 and tooltip text ≥ 7:1
    (`tint.test.ts` checks every theme, preset, 200 hues and each strength). A grey lends no hue
    (no tint); OLED's black stays black. See-through with the album backdrop, `--bg` stays
    untinted: the backdrop's own canvas is the glass, already tinted with the album.
  - **Album colours** (`useAlbumColour` in `applyColors.ts`): the 64 px cover the backdrop reads, through
    the same palette cache; `pickAlbumAccent` takes its most colourful colour (OKLCH C ≥ 0.05; a
    black-and-white cover gives none and your accent stays). They swap at once (no transitions),
    wait for 1.5 s of quiet after quick skips, stay through a pause, give way to yours 5 s after
    nothing plays (or a sign-out), keep the first paint's colour until the player first answers,
    and change nothing while the window is hidden (no cover is read): they catch up when it shows.
    Never on High contrast, which Settings says. Performance mode keeps them; they never touch the
    window material.
- **First paint**: the colours are cached in `ss.accentVars` (`{ theme, vars, album }`): written
  at once, but at most every 30 s while album colours drive them, and when the window hides or
  the page goes. `index.html`'s inline script applies them before first paint, together with the
  theme and the see-through level (`--bg-alpha` / `--surface-alpha`, from the settings with the
  same maths as `transparencyVars`), so there is no flash of the wrong colours or of a solid
  window; `applyColors.ts` starts from the cached album colour until the player answers, and leaves the
  page as painted while the tint maths loads. The script allow-lists theme and accent ids, and
  takes from the cache only exact names: `--accent(-hover|-ink|-text|-glow|-soft)`,
  `--chart-(1|ink)`, `--heat-[1-5]`, and while `ss.colors` has a tint on (never on High contrast)
  `--bg`, `--surface-[123]`, `--border(-strong)`, `--tip-bg`; values only `#rrggbb` or
  `rgb(...)`, never `--bg-alpha`. Keep it in step when adding a theme, an accent or tint token, or
  changing `transparencyVars`; `settings/firstPaint.test.ts` runs it against hostile caches. The
  web build's CSP hashes the script (`vite.config.ts`), the desktop's Tauri.

### Layout and customisation

- **The layout** (`settings/layout.ts`): one persisted store, `ss.layout` (version 1, `anyVersion`,
  `followOtherTabs`, a `merge` that checks what it must), kept per device, not per account; only an
  item start page names its account (`demo` or `user:<id>`). It isn't part of `ss.settings`, whose
  1.3.0 `sanitizeSettings` drops fields it doesn't know, and a missing key is the layout Statsify
  always had. Start-up stays small: as the store loads only the Overview's widgets (and their
  options) are checked, and the shell reads the sidebar's order safely as stored (`useNavPrefs`).
  Every other part is kept as stored, so a newer version's sidebar pages, tabs or start page
  survive this one, and checked where it's read, by code that loads with what reads it: the start
  page in `settings/start.ts`, and sections, song lists, card pages, New releases and the sidebar
  as Settings edits it in `settings/pageOptions.ts` (`sanitizeLayout` there checks the whole
  layout). A part is kept only if it writes back as JSON within 20,000 characters (`asStored`):
  nested deeper than `JSON.stringify` goes, it would make every later change throw, and a
  `__proto__` key is dropped (zustand copies the state with `Object.assign`, which would make it
  the state's prototype). Never read a part straight from the store.
- **The Overview** is a list of `WidgetInstance`s (`useOverviewWidgets`): at most 16, ids
  `^[a-z0-9-]{1,24}$` (a default widget's id is its type), Top tracks, Top artists, Playlist and Top
  albums allowed more than once. Options are checked as the store loads (`widgetOptions`): only
  those the type takes, of the right kind (none: the widget's defaults, 4 weeks and 6 rows), so
  nothing else is written back. Read them with `widgetOptions(widget)` all the same, which gives
  them their types, and change them with `setWidgetOptions`. An empty
  list is kept (the page says how to get its widgets back); one that isn't a list, or holds only
  junk, is the default, which matches the Overview before 1.4.0. `overviewRows` pairs half-width
  widgets in order (one without a partner spans its row) in an `@container` grid, never
  `grid-auto-flow: dense` or CSS `order`, so reading order is the order seen (WCAG 2.4.3).
- **Widgets** (`components/widgets/`): each type is named in `settings/layout.ts`
  (`WIDGET_TITLES`). `registry.ts` draws the six of the default Overview, which come with the page;
  every other type is in `extraWidgets.ts`, one file
  fetched the first time the page holds one (`loadExtraWidgets`; a failed fetch stays failed until
  a widget's Try again, because widgets read it with `use()`). `Widget.tsx` puts each widget in its
  own error boundary (`ErrorState` with Try again, and Remove from Overview) and hands it its options
  already checked (`WidgetProps.options`, from `widgetOptions`), so no widget reads them itself.
  What the gallery says about a type (description, where its data comes from, icon) and the widths
  it takes are in `catalog.ts`, with the rest of the widgets' customise code: the gallery
  (`AddWidget`, `WidgetGallery`, `PlaylistPicker`), each widget's name and menu choices
  (`widgetMenu.tsx`: Width, Rows, Range, Choose a playlist) and new ids (`adding.ts`: the type, then
  `type-2`…; another Top tracks starts on a period the page doesn't show yet). That code is in the
  customise chunk and imports nothing from `registry.ts`: a module both the Overview and the
  customise code import becomes a file of its own that opening the Overview waits for (one start-up
  holds, as `layout.ts`, is fine). For the same reason the gallery's icons are ones the app starts
  with or nothing else uses. Widgets made from the
  history (This week, On this day: `analytics/widgets.ts`) wait for it with `HistoryGate`, which
  shows their shape while it opens, its error, and the import nudge when there are no plays.
- **Sections** of Insights, Now Playing and Artist: `CustomisableSections` with `useSections(page,
  defaults)`. Saved ids the page doesn't know are left out; known ones missing from what was saved
  (sections added since) take their default place (`mergeOrder`, which the sidebar's order uses too).
  Insights' History tab lays out what follows its summary (`charts`, `top-lists`, `records`,
  `habits`, `discovery`, `least-played`, `years`, `podcasts`), its Spotify data tab all but its
  summary (as the page `spotify-data`: `EXPORT_SECTIONS`), Now Playing its cards (`lyrics`,
  `queue`), an artist's page `ranking`, `history`, `in-top` and `albums`. A section's own top margin
  is `mt-10 first:mt-0` (as `Section` has), so it's spaced alike wherever it's moved. Both of Insights'
  tabs start with `SectionLinks`, a line of links to the sections shown, given the same list.
- **Links to a part of a page** (`JumpLinks` in `ui/`, `useLanding` in `lib/landing.ts`; Insights and
  Settings): `/insights#records` or `/settings#interface-size` brings that part into view with focus on
  its name, whether the page is open already or not, and after a reload. Each is an entry in the history,
  so Back returns to the links.
- **Song lists, card pages, New releases**: `useSongListOptions()`, `useCardOptions(page)`,
  `useReleasesPrefs()` and their setters in `pageOptions.ts`. The pages read them and pass them on,
  so the checking stays out of start-up (`TrackRow`, `TrackList` and `Cards` load with the Overview).
- **View options** (`components/pageOptions/ViewOptions.tsx`, a `ChoiceMenu` on an outlined
  `SlidersHorizontal` button): `SongViewOptions` on song lists (Playlist, Album, Liked Songs, Top
  tracks, Recently played) with Density (Comfortable 64 px or Compact 48 px rows) and the columns
  the list has (Album; Date added on playlists and Liked Songs; Length), shared by every song list;
  `CardViewOptions` on card pages (the Library's tabs share `library`, Top artists and albums `top`,
  New releases `releases`) with Layout (Grid or List) and Size (Small or Large). Pass the song
  options to `TrackList` (`density`, `showAlbum`, `showDuration`, and `extra` only with Date added)
  and its skeleton; a compact row keeps both its lines and their 24 px target spacing, and
  `VirtualRows` places rows by `rowHeight(density)` and places them all again when it changes (rows
  are never measured). Card pages render `CardView` (`components/pageOptions/CardView.tsx`) with
  `CardItem`s, which are `MediaCard`s in a grid (Small is `CardGrid`'s `small`) and `MediaRow`s in a
  list (Play on the cover, the menu at the end); `CardViewSkeleton` loads in the same shape. A long
  library's cards past the first 60 follow a hundred at a time, all of them on the page in the end
  (Find, Tab and Back need them), and the page tells each what the shelf holds: `useShelf` in every
  card's menu took longer than the cards.
  The small modules page options are made of (`pageOptions.ts`, `start.ts`, `ViewOptions`,
  `StartHere`, `useStartGone`, `ChoiceMenu`, `CustomisableSections`) come as one file, the
  `pageOptions` group in `vite.config.ts`: as a file each, a playlist opened as the start page took
  32 files to start. A module joins it only if most pages with page options need it (`CardView`
  stays out: playlists and albums would carry it for nothing).
- **The sidebar and phone tabs**: `nav.order` (each page keeps to its group), `nav.hidden` (never
  Settings: it's where a page is shown again) and `nav.tabs` (four distinct pages, or the default),
  edited in Settings › Layout (`components/settings/LayoutSettings.tsx`, through `useCheckedNav` and
  `setNavPrefs`). `arrangeNav` in `components/layout/nav.ts` puts the links in order for the sidebar
  and the More sheet, comparing what's stored only with its own paths, and never leaves Settings out
  whatever is stored; a group with every page hidden goes. `NavItem.badge` is a component drawn
  inside the link (its words are part of the link's name), told whether the link shows only its
  icon (`compact`). Pages without a link of their own mark the section they're in (`useSection.ts`):
  the Library for a playlist, Now playing for the lyrics, and for an album or artist the section it
  was opened from (`aria-current="true"`, not `"page"`).
- **Focus and announcements while customising**: entering customise mode moves focus to the bar's
  heading, and a page opened in customise mode keeps it there (`useRouteFocus` prefers the bar's
  heading to the page's `h1`); Done, Esc and Cancel give it back to Customise. A move (Alt + ↑ / ↓,
  or the menu's Move items) announces the new place and scrolls the moved control into view
  (`scrollIntoView` "nearest", which respects the bar's scroll padding); code that moves a control
  without scrolling dispatches `TIP_FOLLOW` (`ui/tips.ts`) on `window`, so its tooltip follows it.
  A control that removes itself (Reset sidebar, Reset tabs, Restore default) moves focus to what
  follows it (the group's label, the page's `h1`) and announces what it did. In a `short:` window
  the bar scrolls with the page rather than sticking, and the scroll padding applies only while it
  sticks.
- **The start page** (`useStart`, `setStart`, `sanitizeStart` in `settings/start.ts`): a page from
  `START_PATHS`, or a playlist, album, artist or folder ("Open Statsify here" in a pin's menu and in
  the ⋯ menu of a playlist's, album's or artist's header (`ItemMenu` in
  `components/pageOptions/StartHere.tsx`), which then offer "Stop opening Statsify here"; Settings ›
  Layout's "Open on" lists the pages and the item chosen). The index route's element is `StartRoute`
  (`settings/startRoute.ts`): on the first address of a page load only (`location.key ===
  "default"`, the Overview's own address with nothing after it) and with a start page set, it
  renders `StartRedirect` (`settings/startPage.ts`, a lazy chunk), which decides once per load
  (`resolveStartPath`) and `<Navigate replace state={{ start: true }}>`s there. The logo and the
  Overview link come later and open the Overview (which a reload then keeps, as its address has a key
  in the history), and so does an error screen's "Go to overview" (`openOverview` in
  `pages/ErrorPage.tsx`), or a start page that fails would open again; deep links open what they say. The desktop
  sign-in finishes on the first address, so it opens the start page; the web callback navigates to
  `resolveStartPath()` itself, unless a page was asked for. `main.tsx` fetches `startPage.ts` at once when a start page is set and
  prefetches the start page's code instead of the Overview's. An item opens only for its account
  (`demo`, or `user:<id>` from the tokens, known once Spotify has said): another account's, or one
  not known yet (just after signing in), opens the Overview (which is what **Open on** in Settings
  then shows, never the other account's item by name) and stays chosen; a folder no longer on the
  shelf opens the Overview, says so like the others (below) and is forgotten. A playlist, album or
  artist page opened with `state.start` calls `useStartGone`: a 404 (or a 400 for an id Spotify can't read) forgets the start
  page with the toast "Road trip isn't available any more · Statsify will open on Overview" and
  "Choose another" (`/settings#layout`); offline, 5xx and 429 keep it. Only `startRoute.ts` is
  start-up code: keep it to the check whether a start page is set.
- **Customise mode** (`components/customise/`): `customiseStore.ts` holds which page is laid out
  and its part of the layout when the mode began (Cancel puts it back). Changes are saved as they're
  made. `CustomiseButton` sits in the page header (`aria-pressed` while customising); Settings ›
  Layout's "Customise Overview" starts the mode and opens the Overview. Everything else is one chunk,
  `loadCustomise` (`customiseMode.ts`), fetched on the button's hover or focus; `startCustomise` waits for
  it, so the bar and the editors are always here when the mode begins, and says so if it can't be
  fetched. The page's editor (`PageEditors.tsx`) draws `CustomiseBar` first, sticky over the items: a
  region, "Customising Overview", with Add widget (the Overview), Reset to default, Cancel and Done.
  Entering moves focus to its heading and says what to do; `<main>`'s `scroll-padding-top` follows
  the bar (2.4.11), and `data-customising` on `<html>` moves toasts above the player, clear of its
  buttons (`styles/index.css`). Esc is Done: a capture-phase listener that prevents the default, so
  the shortcuts' Esc (leaving full screen on Windows) never runs as well; a menu, dialog or drag
  takes Esc first. Another page (`CustomiseEndsElsewhere`, in the app shell) or a new session ends
  the mode, keeping the changes. Each item is an `EditFrame`: its header is the drag handle, with one
  menu (Move up, Move down, Move to top, Move to bottom, its own choices such as Width, then Remove or
  Hide), Alt + ↑ / ↓ on the menu button, and the item below it `inert` (a preview that takes no clicks
  or focus). Hidden sections wait in a "Hidden sections" tray with Show. Remove and Reset say so in a
  toast with Undo (`offerUndo`; `returnWidget` puts a widget back, never pushing another off a full
  page), which goes with the changes on Cancel. Nothing drags on touch: the menus do the moving there.
- **Reordering** (`useReorder`), for pins, the Settings lists (`ReorderList`) and customise mode:
  items are the list's children with `data-reorder-key`. The hook is the small part that loads at
  start-up (the pins use it): it notes presses and Alt + ↑ / ↓ on the list and hands them, and the
  menus' moves, to `reorder.ts`, fetched when a pointer first comes over such a list or with the idle
  preload. Moves are announced ("Moved Focus Flow to position 2 of 3"), give focus back to the
  control that had it, and count at once, so two quick presses both move. Dragging (mouse and pen
  only, after 6 px): items move live as the pointer passes a neighbour's middle, in a column or in
  reading order (`axis: "grid"`, rows of one or two), the list scrolls near its edge (with
  Chromium's scroll anchoring off, or the page would follow the item instead of the pointer), a move
  is undone only once the pointer comes back 12 px, Esc puts the item back (`reorderActive()` while it
  lasts), a press let go before the code arrived is a click,
  and the click that ends a drag is swallowed. Every drag has the same moves in a menu (WCAG 2.5.7).
- **Menus with choices**: `ChoiceMenu` (`ui/ChoiceMenu.tsx`, a `Menu` that loads with the pages
  that offer choices) draws items with `kind: "radio" | "checkbox"` and `checked` as
  `menuitemradio` / `menuitemcheckbox` with `aria-checked`, and items next to each other with the
  same `group` under it, as a `role="group"`. A plain `Menu` draws every item as an action.

### Developer log

`lib/devlog.ts` holds the entries: errors, console output, every `fetch` (method, endpoint, status,
timing, bodies), desktop commands, pages and app events. They live in memory only and are exported
only when the user chooses. `lib/devlogCapture.ts` feeds it from start-up: uncaught errors and
rejections, the console, `fetch`, commands (through `lib/platform.ts`'s `invoke`, big payloads
summarised) and slowness (the page not answering for 250 ms, the app's own files taking 1.5 s).
`useDevlogWatchers` (mounted in `App.tsx`, so signed out too) adds the session, pages, playback and
settings.

- **Adding to it:** `devlog.error/warn/info/event(source, message, data?)`, or `logCall()` for what takes
  time: it shows as waiting until the function it returns is called. The same entry again right after
  the last one counts up (`count`, `last`) instead of taking a line. Log an app event once per thing the
  user would recognise, with counts and sizes: never plays, what an export holds, file names, or the
  names of people and devices (`toast`'s `logAs` gives such a toast other words).
- **Limits:** 1,500 entries and 6 million characters. The oldest go first, but the newest 300 problems
  outlive the calls around them.
- **Masked before recording** (`lib/redact.ts`), in URLs, headers, bodies, messages, stack traces and
  odd-shaped data: tokens and whatever looks like one, codes, `state`, verifiers, secrets, cookies,
  Authorization headers, e-mail addresses, account names and ids, device names, home folders. Its
  patterns are linear-time, as what they read can be hostile.
- **A signed-in session ending** (sign-out, expiry, demo) clears what holds that account's answers; the
  sign-in itself, start-up, connection and storage entries stay, so a failed sign-in can be looked into.
  `devlogEpoch()` counts clears: whatever keeps entries (the panel while it's held) drops them when it
  changes, and a call that ends after a clear isn't recorded.
- **The panel** (`components/devlog/`) loads when it first opens and follows the log only while open, at
  most five times a second (`DevlogLayer` keeps the shortcuts). `entries.ts` is its pure part: the
  words for a status, the tries of one request, the filter, the text to copy. `LogRow.tsx` is a row and its
  details, `systemInfo.ts` the System tab. Paused, scrolled down or with an entry open, the list holds
  still and says how many are new. Its rows are one tab stop, with the arrow keys, Home and End.

Right-click (or Ctrl + Shift + L) opens it; on desktop, F12 opens the WebView inspector
(`open_devtools`).

### Updates

The desktop app finds, downloads and installs its own new versions. Nothing is downloaded or
installed until the user says so.

- **What it trusts:** `latest.json`, from the latest full release on GitHub, says which version is out
  and where its packages are. A package is installed only if the key in `tauri.conf.json`
  (`plugins.updater.pubkey`) signed it, for the version announced (`requireSignedVersion`: an older
  signed package can't pass for a new one). The commands take no arguments and Tauri's own updater
  commands aren't granted, so the page can't choose an address, a key or a file.
- **Which copies update themselves** (`method_for` in `updates.rs`): the Windows installers, the
  AppImage and a Mac app in a folder it can be replaced in. The portable `.exe`, the `.deb` and builds
  without a key lead to the release's page (`download`); a Mac app still on its disk image is told to
  move first (`move`).
- **When** (`keepChecking` in `updates.ts`): ten seconds after start-up, then six hours after each
  answer, or ten minutes after a check that got none, unless "Check for updates" is off or the demo is on;
  opening `/updates` checks too, while no newer version is known. A failed check is said on that page
  only. A version is offered in a toast once (`ss.updates`: `offered`, `skipped`, `ran`) and by the top
  bar's link until it's installed or skipped.
- **Installing:** the app waits for plays and settings still being saved (30 s and 5 s at most), and
  doesn't update while an import still runs. Then the shell replaces the app and restarts it. There is a whole app on the disk at every moment: the shell
  replaces the AppImage itself (`replace_appimage`), since Tauri's updater moves the old one away before
  it writes the new one. Cancel counts at any moment before that, also before the
  shell has started the download. `/updates` opens signed out too, since a new version may be what
  fixes signing in.
- **Publishing** (`release.yml`'s "Sign the updates"): signs each package and writes `latest.json` with
  `scripts/update-manifest.ts`, which checks every signature as the app will and fails the release over
  one it would refuse. Without a key the file only announces the version. docs/RELEASING.md has the
  one-time set-up; the private key is a repository secret and never in the code.

### Desktop shell

`lib/platform.ts` is the only bridge to Tauri. Its functions degrade gracefully in the browser,
import Tauri modules lazily, and log every command. `IS_DESKTOP` and `IS_MAC` (`lib/env.ts`) are
read once at start-up. `desktopOs()` names the system from `TAURI_ENV_PLATFORM` (`"darwin"` is
macOS); only the e2e fake desktop has none, and there a Mac's user agent means macOS and anything
else Windows.

| Command                 | Purpose                                                     | Notes                                               |
| ----------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| `app_info`              | Version, OS, architecture                                   |                                                     |
| `open_devtools`         | WebView inspector (release builds too)                      | Only shows the user their own app                   |
| `oauth_listen`          | Start or retarget the loopback sign-in listener             | Async; binds 127.0.0.1 only; emits `oauth-callback` |
| `oauth_cancel`          | Stop a pending listener                                     | Async (waits for a sign-in still binding the port)  |
| `set_tray_tooltip`      | Current song in the tray tooltip                            | Clipped to 120 UTF-16 units (Windows holds 128)     |
| `history_load`          | Whole account history as a binary blob                      | Async, blocking worker; raw IPC response            |
| `history_apply`         | Insert/delete plays and account metadata in one transaction | Async; validates everything                         |
| `history_delete`        | Erase an account, drop unused songs, VACUUM, empty the log  | Async                                               |
| `history_stage`         | One part of a whole history, into the connection's TEMP database | Async; lands only with `history_apply`'s `staged` |
| `history_info`          | File path, size, play and song counts                       | Async                                               |
| `account_data_load`     | What was kept of a data export, as saved (`null`: nothing)  | Async; same file and refusals as the history       |
| `account_data_save`     | Replace it: one JSON object per account                     | Async; ≤ 64 MB; removed parts leave no trace in the file |
| `account_data_delete`   | Forget it, VACUUM, empty the log                            | Async; the history stays                            |
| `state_load`            | The saved copy of the UI's `ss.*` keys (`null`: removed)    | Async; a file it can't read is an error, never "empty" |
| `state_save`            | Save changed keys (`null` removes), atomically             | Async; only valid `ss.*` keys, values ≤ 1 MB, file ≤ 4 MB |
| `update_check`          | The latest release, and how this copy gets it              | Async; asks GitHub                                  |
| `update_download`       | Download it and check its signature                        | Async; `update-progress` events; one at a time; `Err("cancelled")` |
| `update_cancel`         | Stop the download                                          |                                                     |
| `update_install`        | Replace the app with what was downloaded and restart       | Async; refused if nothing was downloaded            |
| `spotify_launch_hidden` | Start Spotify minimised; `"running"` if it already runs     | Async; `Err("not_installed")` or a readable message |
| `window_set_material`   | Mica, Acrylic or none behind the window (or `reassert` it)  | Windows only, no-op elsewhere; runs on main thread  |

Events from Rust: `oauth-callback` (`{ url }`), `tray-action` (`play-pause`, `next`, `previous`) and
`update-progress` (`{ received, total }`, in bytes). The tray menu also has Open and Quit; left click shows the window. A second launch
focuses the running app (single-instance plugin), and window size, position, maximised, visible
and full-screen state are remembered (`window_state_flags()`: everything but decorations, which
come from the config alone; Mac installs from before the native frame saved `decorated: false`).
On Windows and Linux the window is frameless and transparent; `TitleBar` draws the controls and
drag region (its buttons touch the window's edges, so their focus rings are drawn inside them;
Close takes Windows' caption red, `--caption-close`, under the pointer or focus).

**macOS** keeps the system's frame (`tauri.macos.conf.json`: decorations, `titleBarStyle:
Overlay`, hidden title, the traffic lights placed in the app's 36 pt title bar,
`acceptFirstMouse`): native rounded corners, shadow and full screen in its own Space, and the
frame light or dark with the app's theme (`setWindowTheme`). `TitleBar` then has no buttons, only
a drag region (`data-tauri-drag-region="deep"`, so its centred title drags too; a double-click
zooms) with 80 pt clear each side for the lights. Those are window points: the interface size
zooms the WebView but not the lights, so `apply.ts` publishes the zoom as `--ui-zoom` and the bar
(and the full-screen player's top, `MAC_TITLE_BAR_HEIGHT`) divide by it. Full screen is the green
button or ⌃⌘F, which the default app menu's Toggle Full Screen answers (the page lets it through;
F11 is Show Desktop on a Mac); the window's resize brings the app's full-screen state along
(`useWindowFullscreenSync`, in `App` so the landing and set-up pages follow it too), and
`WINDOW_FULLSCREEN_KEYS` is what the app advertises. Esc doesn't leave full screen there (it
still closes the full-screen player, menus and dialogs). The Ctrl shortcuts take ⌘ too, and the
Mac build advertises ⌘ (`MOD_KEY` in `ui/shortcutKeys.ts`, the shortcuts list, Settings, the right-click
menu, which also drops the keys WKWebView doesn't have). The red button and ⌘W ask the UI
(`useMacWindowClose` in `App`, through `onWindowCloseRequested`): with "Keep running in the menu
bar" the window hides, otherwise the API closes it (`destroy`) and the app quits. A full-screen
window leaves full screen first and hides once it is out (`leaveWindowFullscreen`: the resize
that finds it out, then 400 ms without another, 1.5 s at most), since tao reports it out at once
while macOS still animates, and a window hidden then leaves its Space behind, black; more close
requests meanwhile are ignored. A Dock click while it is hidden (`RunEvent::Reopen`) shows it
again. Window materials are Windows-only. `acceptFirstMouse` is a trade-off: an inactive window
drags by its title bar in one go (without it, the first click only activates it; tauri#4316),
but the first click on an inactive window also acts on the page, as on Windows.

**Saved state** (`lib/keptState.ts` ↔ `src-tauri/src/app_state.rs`): the WebView keeps
localStorage in its own database and writes it to disk a while after each change, and Windows ends
the app abruptly when it shuts down or the installer updates it (tao answers `WM_ENDSESSION` with
`process::exit`). The WebView could then lose its latest writes (a refresh token Spotify had
already replaced: signed out at the next start) or all of its storage (no settings, no Client ID,
no sign-in, while the history in SQLite was fine). So every write to a kept `ss.*` key
(everything but `NOT_KEPT`: the artwork and colour caches, a rate limit and a sign-in in progress; the layout,
the colours and New releases' last look are kept, `KEPT_KEYS` in `lib/olderVersions.testdata.ts`)
also goes to
the shell at once (`ss.resume` at most every 30 s; everything when the window hides), removals as
`null` (keys the shell would refuse, or values over 1 MB, stay in localStorage only), and Rust
writes `app-state.json` in the local data folder (`app_local_data_dir`: on Windows not the roaming
one, which could carry one sign-in's tokens to another PC): a new file, flushed, renamed over the
old one (0600 on macOS and Linux). A file from a newer format is refused and left as it is. Every write counts up the file's **generation**, which the UI
notes in localStorage (`ss.kept`) once the save has landed. Before the first render, `main.tsx`
asks for the file (`restoreKeptState`) and decides which side is right:
- localStorage behind the file (its note is older, or missing) lost writes: the file's values go
  back into it;
- localStorage level with it, but different, was changed without the file, by an older Statsify
  that doesn't keep it (switching versions back and forth): localStorage is copied to the file;
- a WebView holding none of the kept keys lost them, whatever its note says: it never erases the
  file.
Then it rehydrates the persisted stores and takes the session put back without starting a new one
when it continues the one read at start-up (`storedSessionContinues`, `takeStoredSession`:
nothing ran under the old one, and stores that clear themselves on a new session would lose what
was put back); another account's session starts a new one, then `putBackRestored`. Nothing is
saved before the file has been read: if it doesn't answer within 3 s the app shows without it,
keeps trying (backing off; a read with no answer after 10 s is asked again, two at most), and
when it answers takes what it holds (`onLateRestore`: a new session, `putBackRestored`,
rehydrate). Where the file is ahead, a change made meanwhile on a value the WebView had lost loses
to it (a sign-out after a refresh refused for a spent token); one made on the file's own value
(signing out or trying the demo while the file was slow) stands; and for a persisted store the
fields the change touched are laid over the file's value (`appStorage` notes each change, with
what the key held, before writing; stores register their defaults through `followOtherTabs`). A
token refresh waits for the file (`whenKeptRead`, up to 20 s), retries with a newer refresh token
of the same sign-in before signing out, and isn't sent at all for a sign-in the file says is over,
so a spent token never signs anyone out. A cancelled or failed desktop sign-in takes whatever
session storage then holds. Timing uses
`performance.now()` (the wall clock can be set back at boot), and a save the shell doesn't answer
in 15 s counts as failed. A file that can't be read is neither trusted nor overwritten. The
browser build has none of this.

**Capabilities** (`capabilities/default.json`) grant the main window only what the UI calls: event
listen/unlisten, a few window calls (minimise, maximise, close, hide, drag, full screen, the
window's light or dark theme, and reading whether it is maximised, minimised or full screen),
webview zoom, and opening `https://`
and `spotify:` links. `capabilities/macos.json` adds, on macOS only, `destroy` for the close
button the UI answers there, so Windows and Linux get nothing more. Window materials go through
the app's own `window_set_material`, not Tauri's `set_effects` (not granted). App commands need no entry (there is
no app manifest), but only the app's own origin can call them; `tests/every_command_ipc.rs` checks
that every registered command refuses remote origins under the shipped config. **CSP**: `tauri.conf.json` limits scripts to the app itself and network access to
Spotify's API and accounts hosts, LRCLIB and the IPC channel; images and media to Spotify's CDNs;
frames to `open.spotify.com` (preview embeds). The web build gets an equivalent CSP from
`vite.config.ts` (hash for the inline script, plus Spotify's SDK hosts). A `<meta>` CSP can't set
`frame-ancestors`, so `main.tsx` refuses to start inside any frame (clickjacking) and shows
`pages/Framed.tsx` instead; hosts that can send headers should add `frame-ancestors 'none'` too.

## Spotify Web API constraints

The code works around these; don't "fix" code that looks odd without checking this list.

- **Development Mode (February 2026 rules):** at most five users per Client ID (hence bring your
  own Client ID), the app owner needs Premium; `popularity`, `followers`, user `country`,
  `product` and `email` are gone; no batch lookups (`/tracks?ids=`, `/artists?ids=`), no artist
  top tracks, no other users' profiles or playlists. Every such field is nullable in
  `spotify/types.ts`, and the UI explains what's unavailable.
- **Playlist shape changed:** `playlist.tracks` → `playlist.items`, `item.track` → `item.item`,
  and `/playlists/{id}/items` replaces `/tracks` (with a fallback to the legacy path). Normalisers
  accept both shapes.
- **Library writes:** one endpoint for every kind of item, by URI: `PUT` / `DELETE /me/library`
  and `GET /me/library/contains` (one boolean per URI), with `uris` comma-separated in the query
  string and at most 40 per request. The per-type writes (`PUT /me/tracks` and the like) are gone
  for Development Mode apps (Statsify reads Liked Songs with `GET /me/tracks`). Saving needs
  `user-library-modify`; checking, `user-library-read`.
- **Smaller pages:** `/artists/{id}/albums` refuses `limit` above 10 (paged in tens, then fives);
  search returns at most 10 results per type. That list holds an artist's albums before their
  singles, so New releases asks once more for singles when a page of albums hides them.
- **History limits:** no total-listening-time endpoint, and "recently played" returns only the
  last 50 plays without play duration. Hence the export import, periodic sync, and the
  "estimated length" flag for recorded plays.
- **Genres** are per artist only; All time looks up the 50 most-played artists, a few at a time.
- **Folders** made in the Spotify app aren't exposed; Statsify has its own.
- **Redirect URIs** must be HTTPS or a loopback IP literal; `localhost` is rejected. Hence
  `127.0.0.1` everywhere.
- **Playback control needs Premium** (403 `PREMIUM_REQUIRED`); with no active device the API
  answers 404 `NO_ACTIVE_DEVICE`; restricted devices answer 403. Spotify reports the playback
  position only when polled, so the UI interpolates, and the lyrics clock smooths.
- **Rate limits:** 429 with `Retry-After`. All Client IDs of one developer also share a quota: once
  it's used up, the 429's `reason` is `QUOTA_EXCEEDED` and the wait can be most of a day. The limit
  counts the last 30 seconds and isn't published, so the numbers in `spotify/pace.ts` are a guess:
  only a 10,000-song list comes near them, and they fall as soon as Spotify refuses a request.
- **Previews:** `preview_url` was deprecated for new apps (November 2024); the embed player is
  the fallback.
- **No lyrics in the public API** (the private endpoint would need users' cookies): LRCLIB.
- **Audio:** Spotify's protected audio needs Widevine, which desktop WebViews lack, so the desktop
  app controls the Spotify app instead of playing itself.
- **Images** come as 640, 300 and 64 px variants; `lib/images.ts` picks the smallest sharp one.

## Conventions

### Naming and files

- React components: `PascalCase.tsx`, one main component per file (pages default-export). Hooks
  `useThing`. Other modules `camelCase.ts`. Tests beside the code as `*.test.ts(x)`; e2e specs
  `e2e/*.spec.ts`.
- Zustand stores are `useX` hooks created with `create`; persisted ones use a `name` starting with
  `ss.` (all `localStorage` keys do) and `storage: createJSONStorage(() => appStorage)`, and
  stores holding the user's data or choices call `followOtherTabs()` (`lib/storage.ts`) so two
  tabs never overwrite each other (and are rehydrated after a desktop restore). Other keys go
  through `appStorage`, `writeJSON` or `removeKey`, never `localStorage` directly, so the desktop
  app keeps its copy (`lib/keptState.ts`); a cache that is cheap to lose goes in `NOT_KEPT`. Never
  change a persisted store's `version`: Statsify 1.0.0 to 1.2.2 drop a store saved under another
  version, so going back to one would reset it (`lib/storeVersions.test.ts` pins them). Change
  shapes compatibly instead (the store's `merge` validates every field), and give every store
  `migrate: anyVersion`, so a store saved under any version is kept. What each release stored is
  in `lib/olderVersions.testdata.ts`. IndexedDB, opened through `database()` (`lib/database.ts`),
  which opens it again after the browser closed it:
  `spotify-stats` (history), `ss.lyrics` (lyrics), `ss.library` (playlists and other answers kept on this device),
  `ss.releases` (New releases), `ss.account-data` (what was kept of a data export).
- Rust: snake_case; commands named `<area>_<verb>` (`history_load`, `oauth_listen`).
- File names must not differ only by case (checked by `scripts/filenames.test.ts`).
- Use the product name **Statsify** in UI text. The repository is `Kkkermit/Statsify` (it was
  `Spotify-Stats`; GitHub redirects the old address). The crate (`spotify-stats`), the bundle
  identifier (`com.kkkermit.spotifystats`) and the web storage names (the `spotify-stats`
  IndexedDB database, the `ss.*` keys) keep the old name on purpose: the identifier decides the
  desktop data folder and the storage names hold web users' data, so changing either would lose
  everyone's history and settings.

### TypeScript and React

- Strict TypeScript, `import type` for types (`consistent-type-imports`), unused variables only
  with a leading `_`. Avoid `any`; raw Spotify JSON is the one place it is tolerated (with an
  eslint comment), and it is normalised immediately.
- Server data through TanStack Query hooks in `spotify/queries.ts`; client state in small Zustand
  stores; derived values with `useMemo`; heavy computations deferred (`useDeferredValue`) with
  `aria-busy` while stale.
- Async work that outlives a session must check the session epoch (or the history store's) before
  applying its result.
- Anything read from storage, the network, an import or the IPC bridge is untrusted: validate it
  (see `sanitizeSettings`, the normalisers, the export parsers) and never crash on bad data.
- Desktop features go through `lib/platform.ts` and must degrade in the browser.

### Styling and design tokens

- Tailwind utilities with the semantic colour roles above (`bg-surface`, `text-muted`,
  `border-line`, `text-accent-text`, `bg-accent text-accent-ink`, ...). **Never hard-code colours**
  in components; add or reuse a token in `styles/index.css` (and, for accent-derived colours,
  `settings/accent.ts`) so every theme and accent keeps its contrast.
- **Windows contrast themes** (`forced-colors`) paint every background in the page's colour. At the
  end of `styles/index.css` the tokens become the contrast theme's own colours, and the fills that say
  something (`bg-accent`, `bg-fg`, `bg-chart`, sliders, switches...) are kept. A colour set any other
  way that means something (a heatmap's cells, a swatch) needs `forced-color-adjust-none`.
- Shared component classes live in `styles/index.css` (`card`, `chrome`, `eyebrow`, `num`,
  `skeleton`, ...); `cn()` joins class names (clsx) but **doesn't merge Tailwind classes**: of two
  classes for the same property (`h-11` from a size, `h-12` passed in), the one the stylesheet
  lists last wins, whatever their order in `className`. A `className` can add to a primitive, not
  change what it already sets: give the override `!` (`!h-12`), use the primitive's own option
  (`Menu`'s `plain`), or make the alternatives exclusive (`open ? "text-fg" : "text-muted"`).
  Likewise `focus-visible:outline-*` after `focus:outline-none` draws nothing (that sets the
  outline style to none): text fields show focus with `field-focus`.
- Layouts must work from 320 px phones to 4K, with no horizontal page scroll (the page or `<main>`,
  which is the scroll container); the e2e tests check this. Use container-friendly layouts and the
  `xs`/`3xl` breakpoints when needed. A component whose layout depends on its own room rather than
  the window's (the sidebar and page padding take a different share at each size) uses a container
  query: `@container` on it (a page's contents are one already, `Page`), `@3xl:`-style variants
  inside (the rankings' columns, song rows). Only these know the interface size: `sm:` follows the
  window alone, so a row that needs room takes both (`sm:@md:flex-row`, as `PageHeader`). A grid that gains columns at a breakpoint starts from
  `grid-cols-1`: an implicit column grows to fit unwrappable content (a long name, a row of buttons)
  and pushes the page sideways on phones. Short windows count too: the `short:` variant (480 px high
  or less: a phone on its side, 200 % zoom) slims the shell's bars to 48 px, and sheets and menus
  never grow past the window (they scroll inside). `sideways:` is a short window at least 480 px wide,
  where the full-screen player puts its two columns side by side whatever the breakpoint. `snug:` (896 px
  high or less: most laptops, and the desktop app's own 1320 × 840) is where the sidebar's rows are 36 px
  rather than 44, so that every main link shows without scrolling at 768 px and up. `low:` (under 320 px
  high: a small screen at 400 % zoom) keeps at least half the window for the page: one 48 px bar at the
  bottom, the player's with More at its end in place of the tabs (its sheet then lists every page), and under
  640 px wide the top bar folds away until focus reaches it.
- A button whose label may be longer than a 320 px phone is wide takes `wrap` (`Button`, `ButtonLink`), and
  grows a second line instead of scrolling the page sideways.
- The top bar shares the page's gutters and maximum width (`Page` in `ui/Layout.tsx`), and both it
  and `<main>` keep a scrollbar's room (`scrollbar-gutter: stable`), so its controls line up with
  the page's edges at every width; keep them in step. The Lyrics page scrolls inside itself and paints
  over that room too (it sets `data-fills-main` on `<html>`).
- **Scrolling stays off the main thread.** `<main>` has `will-change-scroll`, a layer of its own, and the
  opaque canvas behind it where nothing shows through (Windows draws sharp text only there). Don't put
  what makes each frame repaint or restyle on a scrolling page: `backdrop-blur` on repeated items,
  `transition-all` or a transition of `height`, `width` or `top`, a `:has()` on `<html>` or the shell (each
  row a list adds would restyle the page; set an attribute instead, like `data-in-app`). `truncate` clips
  (`overflow: clip`) rather than making each name a scroll container, so `scrollWidth` leaves out what runs
  out to the left (Arabic, Hebrew).
- Controls that stand side by side are equally tall: `Segmented`, `Select` and `FilterInput` of one `size`
  (`sm` or `md`), with a `Button` (`md`) or a `ROUND_OUTLINE` button (`ui/Button.tsx`) beside `md`. A filter
  is a `FilterInput`, with its own clear button. `hover:` never lights up a disabled control
  (`@custom-variant hover` in `index.css`). A long table's header takes `sticky-head` (it scrolls away on
  glass and album waves), and what can be focused in its rows `scroll-mt-14`, so it never hides under it.
- Filters compare with `matchesText` (`lib/search.ts`), so accents needn't be typed.
- Rows that scroll sideways with a hidden scrollbar (segmented controls, chip rows) use
  `useScrollMore` (`lib/hooks.ts`): it fades the edge that hides more and keeps the chosen
  option, and whatever the keyboard focuses, in view. Lists that scroll down do the same with `"y"`:
  the sidebar keeps the current page's link in view, with a fade of its own (`--fade`) shorter than a
  row, which dimmed whole would look disabled. Rows keep room for focus rings
  (`-m-1 p-1`, `scroll-px-1`), and `<main>` has `scroll-py-2`, so a ring at an edge is never cut.
- Cards with a title use `p-5 sm:p-6`; a section's "See all" link takes `-ml-3`, so wrapped under
  its title its text starts where the title does (`e2e/layout.spec.ts` measures these rules).
- Motion is CSS: keyframes (`animate-rise` and the like; the landing page's cards rise in on
  scroll, held until they're in view) and transitions. What also animates out goes in `Presence`
  (`components/ui/Presence.tsx`: toasts, the More sheet, the preview), which keeps it until its
  transitions end: `starting:` classes say where it comes in from, `leaving:` ones where it goes.
  What is leaving is `inert` and presses go through it: something round or behind it has to take
  them (the toasts' stack, the preview's box, the More sheet's scrim). Everything
  must respect reduced motion (system or the app setting, `data-motion="reduced"`) and
  performance mode (`data-perf`), which also removes blur, glow (`--accent-glow`) and decorative
  animation (the playing bars, the lyrics' breathing dots; `index.css`), keeping only spinners and
  loading shimmer. Shortcuts act on the first keydown only (`e.repeat` is ignored), so a held key
  never flips playback or full screen back and forth.

### Accessibility

WCAG 2.2 AA is a requirement, checked with axe in e2e (`noSeriousA11y` in `e2e/helpers.ts`, which
includes 2.2's target size). Use semantic elements and the `ui/` primitives (they handle roles,
labels, focus and keyboard): every control has an accessible name that contains its visible
label, menus and dialogs trap and restore focus (Tab out of a menu moves on to the next control),
switches and radio groups use the right roles (one tab stop, arrow keys). Each page has one `h1`
(focus moves to it on navigation, also to the page already on screen, and screen readers read it;
the page is announced instead only when focus stays in a text field, or goes back to what the page
was left by after Back; a folder in the Library has a heading of its own for it), charts have a data-table view and keyboard exploration,
icon-only buttons have labels and themed tooltips (`data-tip`, not `title`). Status changes go
through `announce()`; errors are `role="alert"`, progress is `role="status"`.

- **Focus is always visible.** The global ring is `--accent-text` (≥ 4.5:1 on every surface; the
  accent fill can be as pale as 1.6:1 on Light). Never `outline-none` without a replacement:
  cards ring themselves when their link has focus, menu items get an inset ring, text fields a
  strong border, and a ring where every border is strong (High contrast, Windows' contrast themes).
- **Skip links** come first in the shell: "Skip to content", then "Skip to player", which focuses the
  player bar's first control past a long list's hundreds of stops.
- **Nothing focused, the keys that scroll still scroll the page** (`useScrollKeys` in `lib/hooks.ts`):
  the window never scrolls, `<main>` does. Pages outside the shell take focus at their `h1` when
  opened from another page (`useArrivalFocus`).
- **Toggles keep their name** and report on/off with `aria-pressed` ("Shuffle, pressed"), never a
  name that describes the next press. A button whose text says the action ("Pin" / "Unpin") has
  no `aria-pressed`.
- **Targets are at least 24 × 24 px**, or spaced so 24 px circles don't overlap (2.5.8).
- **Dragging always has a single-click alternative** (2.5.7): pins move with their ⋯ menu.
- **Single-key shortcuts** (Space, letters, `/ ? [`) can be turned off (`singleKeyShortcuts`,
  2.1.4); check the setting in any new one.
- **Content on hover** (tooltips) can be hovered and dismissed with Esc (1.4.13); toasts wait while
  hovered or focused, and sit in one polite live region (no live roles of their own).
- **Modal dialogs** (`ui/Dialog.tsx`, the only way to open one) sit in the browser's top layer and
  make the rest of the page inert: app-wide layers draw inside the open dialog meanwhile (toasts
  through `useTopDialog()` in `ui/openDialogs.ts`, tooltips and `Menu` popovers inside their
  control's dialog, the right-click menu). Use the same for any new layer; a portal to
  `document.body` would be hidden under the dialog. A dialog's buttons go in `DialogActions` (they
  wrap on a 320 px phone, with the same space above them in every dialog); a field that should have
  focus when its dialog opens takes `data-autofocus` (React's `autoFocus` runs before the dialog
  opens, and opening focuses Close). Esc is taken by the dialog itself (`cancel`), which calls
  `onClose`: the browser would close it at once but report it a moment later, and a key pressed in
  between would find it still open in the app. It ignores the second click of the double-click that
  opened it. Close stays in its corner while the dialog scrolls. When the first click, or Enter,
  takes away what it pressed (a menu's item, a dialog's Close, a link to another page),
  `lib/strayClicks.ts` drops the second, on the whole page: it would press what came up under the
  pointer, or has focus now. A dialog about something on the page makes way when the app moves to another address
  (`useClosesOnMove` in `lib/hooks.ts`), so Back closes it, and layers under a dialog leave the keys
  to it (`topDialog()`). A `Menu` hears keys only with focus in it: it closes when focus goes
  elsewhere, and `useRouteFocus` leaves focus in one that's open.
- **Android's Back** closes a dialog by itself. The two covers that aren't `<dialog>`s, the More sheet and
  the full-screen player, close at it through `useClosesOnBack` (`lib/hooks.ts`: `CloseWatcher`, no history
  entries); a new one needs the same.
- **Tooltips** come from one layer (`components/ui/Tooltips.tsx`, helpers in `tips.ts`) reading
  `data-tip` (never `title`). Give every icon-only or ambiguous control one; don't add one that
  only repeats a visible label. `data-tip-state` adds a toggle's state ("Repeat: off": say it
  through `aria-pressed` too), `data-tip-side` a side (flips and shifts to stay on screen), and the
  key chips come from `aria-keyshortcuts` (first working combination) or `data-tip-keys` for
  sequences ("G I"; "" for none). Set shortcut attributes with `useKeyShortcuts()`
  (`keys("S")`), which drops single-key ones while they're off. A tip that repeats the name is
  `aria-hidden`; one that adds to it describes the control while it shows. Tooltips never show on
  touch, and their colours are the opaque `--tip-*` tokens.
- **Form errors** are shown next to the field (`aria-invalid`, `aria-describedby`) and focus
  returns to it, not only in a toast.

### Loading, empty and error states

Every data view handles all three, using `components/ui/Feedback.tsx`: `Skeleton*` or `Spinner`
while loading, which fade in after 150 ms so a quick answer doesn't flash one (`.loader`; song lists
and card grids use `TrackListSkeleton` and `CardGridSkeleton` from `components/media/`, stat tiles
and chart cards `StatTileSkeleton` and `ChartFrameSkeleton` from `components/charts/`, the same
rows, grid and cards as what arrives, so nothing jumps; a page heading still waiting for its name
says what's coming to screen readers), `EmptyState` (what's missing and what to do: import history,
play something...) and `ErrorState` (friendly title and explanation from `lib/errors.ts`, a Retry
button; a page whose playlist, album or artist isn't there leads to the Library and Search instead).
Toasts (`lib/notify.ts`) for transient results. Both open the developer log with "Technical details". A
toast's title names what happened in a few words, without a full stop, and the description explains;
the same toast again while it shows restarts its timer rather than stacking a copy. Features Spotify
no longer provides say so instead of showing zeros.

### Comments

Comments explain **why**: a Spotify API quirk, a platform difference (Windows, macOS, Linux,
WebView2, WebKitGTK), a security reason, a performance trade-off, a non-obvious invariant. Don't
narrate what the code does, don't leave commented-out code, and don't describe old bugs as if
they were current (say what the code guarantees). Doc comments on exported functions and on
modules that need context are welcome.

### Rust

- No `unwrap`/`expect` on user, IPC, file or OS input; `expect` only for invariants, with a
  message. Commands return `Result<T, String>` with a sentence the UI can show (or a stable code
  such as `"not_installed"` that the UI maps).
- Anything that does I/O or waits (database, processes, binding sockets) runs in an `async`
  command on `tauri::async_runtime::spawn_blocking`: plain (sync) commands run on the main thread
  and freeze the window.
- Never build a command line from UI input; programs and arguments are fixed in code, paths from
  the environment must be absolute.
- SQL uses parameters only. Schema changes bump `SCHEMA_VERSION`, add an idempotent step to
  `migrate`, and update `docs/DATABASE.md`.

## Testing

- **Vitest** (`npm test`): jsdom, `scripts/setupTests.ts`, mocks restored after each test.
  Analytics, parsers, the dataset, diffs and storage (with fake IndexedDB and a fake IPC bridge),
  auth, the client, normalisers, settings and accent maths, lyrics parsing and the clock, the
  player's autostart and resume logic (fake timers), New releases' rules and paced scan (fake
  timers), the developer log's redaction, and key components. Prefer testing pure functions directly.
- **Playwright** (`npm run e2e`): builds the app and serves it on `127.0.0.1:4173`; three projects:
  `desktop` (1366 × 768), `tablet` (820 × 1180, touch) and `phone` (Pixel 7).
  `playwright.config.ts` gives tablet and phone `app.spec.ts` and, from the other specs, only the
  tests whose title contains `[all sizes]` (a `grep` per project, so the rest are never queued
  rather than skipped). Mark a test `[all sizes]` only when its layout or input differs at those
  sizes. Each test should earn its time: check a behaviour once, in the spec that owns it, and
  wait with web-first assertions or `expect.poll` (a fixed `waitForTimeout` only to prove that
  something does _not_ happen), or with `page.clock` for the app's own long timers. CI splits the
  tests between four jobs with `e2e/shard.ts` (below).
  - `app.spec.ts`: demo mode end to end, at every size: every route renders without errors, axe-clean,
    no horizontal scroll; the landing page's cards coming into view; player, library, import, settings
    and the skip link.
  - `performance.spec.ts`: the [Performance budget](#performance-budget): memory after touring every page
    with every widget on the Overview, start-up code per first page and colour choice (and the chunks it
    must not fetch, which must exist in the build), nothing rendered, restyled or asked of Spotify while
    hidden, main-thread work while idle, and the details sheet's code left out of the pages that open it.
  - `signed-in.spec.ts`: the pages against `mock-spotify.ts`: empty accounts, both playlist shapes, hostile
    names and links, 10,000-track playlists and long albums, erasing local data.
  - `sign-in.spec.ts`: the web callback (forged, denied, opened twice), the page asked for while signed
    out, fixing a wrong Client ID on the web
    and desktop, the desktop wait (over the page on screen, signed in or in the demo), expired and revoked
    tokens.
  - `network.spec.ts`: 429 short and long, 5xx, offline and back, a Wi-Fi sign-in page answering instead of
    Spotify, and the words each is told in.
  - `requests.spec.ts`: how many requests go out and when: a 429 on everything waited out together, one of
    unknown length, a long one outliving a reload; pictures only near the screen and from answers already
    here; top lists kept for the next start.
  - `two-tabs.spec.ts`: tabs sharing storage: imports, folders, settings, token refreshes, sign-outs and a
    sign-in as someone else in the other tab.
  - `loading.spec.ts`: a page's code or answers still on their way: slow and failed code, prefetching on
    hover and idle, loaders that wait before they show, shapes where songs and covers arrive.
  - `input.spec.ts`: focus, keys and clicks at awkward moments: double-clicks on what closes a toast or a
    preview, a tab pressed right after More, held shortcut keys, quick full-screen toggling, a seek
    set without pointer or keys, focus while a page's code is still downloading.
  - `random-user.spec.ts`: seeded random clicks, keys, drags and Back in the demo: no error, blank page or
    sideways scroll, and nothing left open or stuck. A failure prints its seed and steps, and the same
    seed takes the same steps again: the page's clock moves only between them.
  - `player.spec.ts`: the player bar and its controls: no Premium, no device, a restricted device, Previous
    at a playlist's first song, controls Spotify refuses greyed out, podcast episodes, quick presses, and
    presses answered before Spotify has.
  - `autostart.spec.ts`: starting Spotify hidden, with `fake-desktop.ts` (fake `__TAURI_INTERNALS__`
    bridge that records every command and rejects unknown ones) and `fakeConnect` (devices coming
    online, in `fake-connect.ts`).
  - `window-material.spec.ts`: every `window_set_material` request (`desktop.materials()`) while
    the fake window loses and regains focus, is dragged, maximised, made full screen (F11 and the
    full-screen player), moved to another scale and minimised: set once, never switched, one
    re-assert after each settles; the page solid before the window goes full screen; Settings,
    performance mode and see-through off, and its tint following the app's theme.
  - `macos.spec.ts`: the Mac app (`fakeDesktop(page, { os: "macos" })`): no window buttons and
    nothing to click under the traffic lights, the drag region, the bar at 380 px and in window
    points at 75 % interface size, ⌃⌘F let through to the app menu, the bar gone in full screen
    (also on the landing and set-up pages), Esc leaving full screen alone, ⌘ shortcuts and their
    labels, the red button hiding (in full screen, once out of it) or closing the window by "Keep
    running in the menu bar", no window materials; customise mode's bar clear of the traffic
    lights, Option + ↑ / ↓ and its keys written ⌥. How the real frame looks needs a Mac.
  - `queue.spec.ts`: Up next and the queue, in its window and beside the page, against a fake queue:
    playing a song from it skips to it and the playlist plays on, songs added play next, a
    double-click jumps once, song menus and previews from the panel, focus kept in it, keyboard and
    axe, links closing the panel, session changes, nothing playing, a queue that won't load, a skip
    that fails partway, Now Playing's card at every size, and the demo's shuffled order.
  - `library-actions.spec.ts`: liking from the player bar and from a song's menu, adding to an
    existing playlist and to a new one, the duplicate question, missing permissions (before
    trying and from Spotify's 403), and that list rows don't each ask Spotify; demo and fake.
  - `playlists.spec.ts`: instant playlists (demo, signed in, missing permission), a playlist's sort order,
    folders, and pins made, dragged and moved by keyboard and menu.
  - `a11y.spec.ts`: WCAG 2.2 AA beyond plain pages: every theme opaque and 90 % see-through,
    with the extreme accents (Mono, yellow, black; one test per theme and look) and the focus
    ring's contrast; open menus, dialogs, sheets, toasts and the full-screen player; a strong tint, a
    custom chart colour and album accents from extreme covers on the Overview with every widget,
    customise mode, the gallery, View options, New releases, Insights and Settings; and what axe can't
    see: focus order out of menus, visible focus, truncated links, radio groups, single-key shortcuts,
    form errors, Windows contrast themes.
  - `customise-a11y.spec.ts`: moving things from the keyboard, by touch and for screen readers: focus and
    tooltips following a moved widget, focus after Reset, Restore default and Done, the customise bar at
    200 % zoom.
  - `tooltips.spec.ts`: themed, hoverable, dismissed with Esc, their state and key chips, contrast in every
    theme, one on every icon-only control, none left behind by a tap.
  - `versions.spec.ts`: updating from v1.0.0 and v1.2.2 (their storage as recorded in
    `app/lib/olderVersions.testdata.ts`), and switching to an older release and back: nothing reset,
    nobody signed out. 1.3.0 and 1.4.0 side by side (1.3.0 → 1.4.0 → 1.3.0 → 1.4.0, on the web and
    on the fake Windows and Linux desktops): the layout (the Overview, the sidebar and tabs, View
    options, the page Statsify opens on, for its account only), colours and New releases' choices
    made in 1.4.0 and everything 1.3.0 kept (sign-in, settings, history, pins, kept playlists),
    1.3.0's own first-paint script (as released) on 1.4.0's colour cache, the shell's copy holding
    1.4.0's keys, and another account's New releases going once 1.3.0 signed in as someone else. The release
    data's `newStorage` and `KEPT_KEYS` say which of 1.4.0's keys the copy keeps and why; Vitest
    starts every release's storage with them beside it (`storeVersions.test.ts`,
    `keptState.versions.test.ts`).
  - `database.spec.ts`: the history database slow, failing (locked, newer version) then retried,
    never answering, returning a corrupt blob; saves of new plays and imports failing or slow, an
    answer lost, reloads mid-sync and mid-import: history afterwards = history before + new plays.
  - `storage-faults.spec.ts`: the desktop app with a saved copy that is slow, fails or never
    answers (reads and saves), a slow, offline, flapping or refusing network and token endpoint,
    and races (restart storms, signing out, trying the demo or signing in while the copy is slow,
    account switches, hiding the window): no wrong sign-out, nothing reset, the UI usable.
  - `restart.spec.ts`: the desktop app after Windows restarts or the installer updates it: a
    WebView that lost all its storage, a rotated refresh token it never saved, a sign-out it never
    saved, starting offline, switching to an older version and back, and playlist folders, each
    put back from (or copied to) the shell's copy. `fake-desktop.ts` keeps its `savedState` and
    `savedGeneration` in the test, outside the page, so they outlast a reload and a wiped storage;
    `restartAfter` changes storage from a page of the same origin that runs no app code, as a real
    restart would (a page still running writes back as it unloads).
  - `updates.spec.ts`: new versions on the fake desktop (`release`, `endDownload`): offered once, the
    download cancelled, refused or cut short, saving before installing, an import still running, skipped
    versions, copies that can't replace themselves, signed out, the check's timing, and none of it in the demo or on the web.
  - `lyrics.spec.ts`, `fullscreen.spec.ts`, `streams.spec.ts`, `devlog.spec.ts`: lyrics in time with the
    song and every lyrics state; the full-screen player, its views' code and the album colours behind the
    app; Streams' ranges and its database round trip; the right-click menu and the developer log.
  - `controls.spec.ts`: controls several pages share: side by side equally tall, a segmented control's pill
    on its option (in Windows' contrast themes too), filters cleared with the cursor kept, nothing disabled
    lighting up, scrollbars at 3:1 in every theme, 24 px sliders, a long table's header and a dialog's
    Close staying in view, a chart's table scrolled from the keyboard.
  - `covers.spec.ts`: covers leaning toward the pointer, still with reduced motion and in
    performance mode, links under them still working, no sideways scroll.
  - `backgrounds.spec.ts`: a see-through window is the same glass everywhere (pages outside the
    shell, the Lyrics page, the full-screen player, measured in pixels: neutral with nothing
    playing, never the stand-in greens), text contrast over the album waves and the tinted glass
    measured against the real pixels behind it (axe can't see a canvas), the same with a tint
    (your colour or the album's) and the album's accent, which never change how see-through the
    window is, frosted panels, and performance mode's missing glow, bars and blur.
  - `window-states.spec.ts`: the background in every window state (in a window, maximised, F11
    full screen, the full-screen player with and without it, focused or not, every theme and
    transparency level, window sizes up to 3840 px wide): glass from the first frame, the exact
    see-through level painted (screenshots with nothing behind the page), no change through bursts
    of move, resize and focus events, the same pixels with another window active (also with a
    tint and the album's accent), customise mode leaving the glass and the window's material
    alone, and a full-screen window that can't be see-through showing the chosen album background. Pixel helpers
    (`paintedAlpha`, `contrastBehind`, `recordBackground`) live in `e2e/pixels.ts`.
  - `account-data.spec.ts`: what else an export holds (`fake-export.ts`), offered, kept and taken
    back: a subset, across reloads, pages and accounts, a full disk, the keyboard alone, every size,
    the desktop.
  - `security.spec.ts`: attacks from outside: another site framing the app, sign-in scopes and
    PKCE parameters (web and desktop), secrets in the developer log's system info, double
    submits, and hostile values in every `ss.*` storage key: in 1.4.0's layout, colours, New
    releases' last look and colour cache too (`__proto__`, `url()`, `expression`, `--bg-alpha`,
    huge and deeply nested values), where only the variables Statsify sets reach `<html>`, reading
    writes nothing back, and what is written once there's something to save holds only what was
    checked.
  - `journeys.spec.ts`: getting around: what a page shows kept in its address and found again with
    Back (a playlist far down a long library too), names, dates, genres and figures leading to their
    own page or stats, Insights and Settings crossed by the links to their parts, and the search: its
    best match, nothing moving as Spotify answers, and finding pages, settings, folders and what an
    export brings.
  - `import.spec.ts`: importing an export: what each file came to, in view and named, files added while
    others are read, a real folder dropped on the page, an import that outlives its page, cancelled,
    failed or stopped by deleting the history, a history of only podcasts, the nudge while only synced
    plays exist.
  - `music.spec.ts`: the playlist, album, artist, Library, Search and Now Playing pages as laid out: song
    titles given room on a phone, section buttons under their title there, very long names, cards' Play
    buttons, an artist's most played, the Now Playing song in view on a laptop.
  - `stats.spec.ts`: the stats and history pages at the sizes and in the states where their layout
    gave way: names and figures given room on tablets and 320 px phones (rankings, every play, the
    saved log, the detail sheet), chart labels on one line, month axes, the calendar on a phone,
    the top lists' grid, the import figures, and loading, failing and empty states that say what
    is happening (the listening clock, offline history pages, Insights before the history opens,
    Top genres), shaped like what arrives.
  - `figures.spec.ts`: every figure the stats pages show for a history worked out by hand (fake
    desktop database, a fixed clock in London): tiles, tables, plurals and rounding on Overview,
    Streams, Insights, All time, the detail sheet, Recently played, Top and Import, and the same
    streams counted alike across pages in the demo.
  - `playlist-cache.spec.ts`: playlists and Liked Songs kept on this device: opening at once after a
    restart, a playlist changed, emptied or deleted elsewhere, local and unavailable songs, offline,
    a 429 mid-download, account switches and sign-outs (mid-download too), two tabs, a damaged or
    full store, adds and likes reaching the kept copies, and Play in Liked Songs once 100 songs are
    here (a request takes no more), while Shuffle and a search or sort wait for them all.
  - `account-insights.spec.ts`: what was kept of an export where it shows, in the demo: Insights'
    Spotify data tab (its address, sections, years, long lists, layout, room beside the queue), the
    searches on the Search page at every size and the line on an artist's page; an export of late 2026
    imported and shown in words, never codes, at every size; with nothing kept, no tab and none of its
    code.
  - `customise.spec.ts`: customise mode on the Overview (Done, Esc, also in F11 on the Windows app,
    Cancel and leaving by another page; dragging in reading order, Alt + arrows and the menus;
    removing, adding and Reset with Undo), the layout kept after a reload and in a second tab,
    Settings › Layout (the sidebar's order and hidden pages, the phone tabs),
    Insights' sections, and moving with the menus alone at every size.
  - `widgets.spec.ts`: the default Overview laid out as before 1.4.0 (without the extra widgets'
    file), every widget in the gallery added, drawn and axe-clean, the gallery from the keyboard,
    half-width pairs and one column on narrow screens, options kept after a reload, the Playlist
    widget, a failing widget kept to itself, and an empty Overview.
  - `colours.spec.ts`: your own accent; the accent from the playing song's cover (changing at once, a
    black-and-white cover and nothing playing giving yours back), High contrast ignoring album
    colours and the tint, the tint chosen in Settings, album colours and tint on the first frame
    after a reload, a chart colour of its own, and no extra window-material request on Windows.
  - `releases.spec.ts`: New releases in the demo (the weeks, axe and fitting the screen at every
    size, filters, Play and the artist link, the New marks until seen) and against the fake
    (`artistCount`, `releases` and `MockLog.artistAlbums` in `mock-spotify.ts`): one request a
    second and at most two per artist, none again after a reload, none while hidden, a 429 waited
    out, the day's 600 counted from what earlier visits kept, an artist that couldn't be checked and
    Try again, no artists, another account and sign-out.
  - `start-page.spec.ts`: the start page of every kind opening on a reload (the logo and deep links still
    opening what they say), an item gone (the toast) against offline and a server error, another
    account's, and focus on its heading.
  - `view-options.spec.ts`: a compact 10,000-song playlist, card pages as lists at every size, and the menu
    from the keyboard.
  - `layout.spec.ts`: the alignment rules pages share, measured in pixels: nothing painted past the
    gutters on a 320 px phone, links and actions in line with their titles, sections and cards
    spaced and padded alike, settings rows set alike, theme tiles level, chart explanations their
    card's width, focus rings whole wherever a control sits, and every page at extreme sizes.
  - `shell.spec.ts`: the app shell, the pages outside it and shared overlays as laid out: the
    More sheet and menus on short screens, the top bar against the page's edges up to 2560 px,
    slimmer bars at 384 px high, long pin names, Settings rows spaced alike, field errors and
    focus, dialog buttons on a 320 px phone, the right-click menu over dialogs, toasts, the interface
    size, and the desktop title bar's focus rings and Close.
  - Shared helpers live in `helpers.ts`: `trackErrors` (assert no page or console errors),
    `noSeriousA11y` (axe WCAG 2.2 A/AA, no serious or critical violations), `enterDemo`, `seedDemo`,
    `seedColours`, `openPage` (through the sidebar), `settled` (wait for `aria-busy` to clear),
    `holdAnswers` (requests that wait), `setVisible` (hide the window), `leaveApp` (another page of the
    same origin), `startCustomising`... What only the fakes need is beside them: `release` and `daysAgo`
    in `mock-catalogue.ts`, `restartAfter`, `argsOf` and `savedHas` in `fake-desktop.ts`. A second spec
    that needs a helper moves it there rather than copying it.
  - Tests assert what users see, using roles and accessible names, not CSS classes.
  - `e2e/shard.ts <n> <total> <file>` writes the `n`th of `total` lists of tests, dealt out in
    turn (Playwright's `--shard` cuts consecutive runs, which gave one job all the slowest specs),
    for `npx playwright test --test-list <file>`; it fails if Playwright doesn't pick every test
    it wrote, and names those it didn't. A test list separates titles with ` › `, so no `describe`
    or test title may contain it (write "the Layout settings", not "Settings › Layout"). CI's jobs serve a build made once (`E2E_PREBUILT=1` skips the build in the
    config's web server) and run two workers each.
- **Rust** (`cargo test` in `src-tauri/`): unit tests in each module (schema, migrations,
  validation, the binary format, random saves checked against a model, a 200k-play history, the
  sign-in listener against raw, malformed, slow and oversized HTTP requests, launch plans,
  window-material plans) and integration tests through the IPC layer with Tauri's mock runtime
  (`tests/`), including hostile input, damaged database files, concurrent calls, rejecting remote
  origins and answering off the calling thread. `tests/process_kill.rs` re-runs the test binary as
  a writer and kills it between staged parts, inside saves, inside erasing and mid-write of
  `app-state.json`, then checks the files hold exactly one finished save; files as every shipped
  schema made them (with and without their `-wal`) open with every row kept. The read-only tests
  skip themselves as root. `tests/history_bench.rs` times the history
  commands and their heap on 200k plays; run it before and after touching that code:
  `cargo test --release --test history_bench -- --ignored --nocapture`. Launcher tests use a fake
  `spotify` script and skip themselves if a real Spotify is installed at a fixed path. Windows-only
  code (the window material's subclass) isn't compiled on the Linux CI runners: check it with
  `cargo check --target x86_64-pc-windows-msvc` where the Windows SDK is available, or rely on the
  Windows desktop build in `desktop.yml`.
- **Workflows** (`.github/workflows/`, every action pinned to a commit SHA, Dependabot keeps them
  current):
  - `ci.yml`: on pull requests and pushes to `main` (not pushes to other branches, which would
    run every pull request twice; start it by hand for a branch without one). Jobs side by side:
    **Build** (`vite build` once, uploaded as `statsify-web`), **Types, lint & unit tests**, four
    **End-to-end tests** jobs that download that build (`e2e/shard.ts`; screenshots of failures
    as `e2e-failures-<n>`), **Website** (`npm run site:test` and `site:build`, on pull requests that
    change `site/`, `docs/` or the README), and the three cargo checks. The branch rules require two checks by
    name: **Lint, test & build**, a job that needs the others and fails unless each passed or
    wasn't needed, and **Desktop shell (Rust)**; keep both names when changing the jobs. A
    "What changed" job skips the end-to-end tests for changes to Markdown, `docs/` and
    `.github/` (other than `ci.yml`), and the Rust checks for changes outside `src-tauri/`;
    a skipped job counts as passed, so use a job-level `if`, never `on: paths`, in this
    workflow (a required check that never starts blocks merging). Also callable
    (`workflow_call`, `run: all` or `build`).
  - `desktop.yml`: installers on Windows, Linux and macOS (universal) when the app's code reaches
    `main`, and on pull requests that change `src-tauri/`, the dependencies, `vite.config.ts` or
    the workflow; also callable. Pre-release versions skip the MSI (WiX accepts numeric versions
    only).
  - `release-on-main.yml`: on every push to `main`, reads the version from `package.json` and,
    when `v<version>` has no tag yet, calls `release.yml` for that commit; otherwise it stops
    there. Releasing is setting the version (`npm run version:set`) and merging it.
  - `release.yml`: called by `release-on-main.yml`, or on a pushed `v*.*.*` tag. It checks the
    version (`scripts/set-version.mjs --check`, and that a full release is on `main`), calls
    `ci.yml` and `desktop.yml`, packages the files with `SHA256SUMS.txt`, signs the updates and publishes a GitHub
    Release with generated notes, creating the tag on the commit when it doesn't exist. The
    "release tags" ruleset must not restrict creating `v*` tags for that (RELEASING.md,
    One-time set-up: a personal repository's ruleset can't list GitHub Actions as a bypass
    actor); otherwise the release is left as a draft for an admin to publish. Pull requests
    that change it, the version script or the update script run a dry run (signed with a key of its own), which calls `ci.yml` with `run: build`
    (the pull request's own CI run has the checks).
  - `pages.yml` (**Website**): builds `site/` from the full git history and tags, runs its tests
    (`npm run site:test`: axe in both colour schemes, no sideways scroll from 320 px to 4K, the
    downloads per system, the changelog, tabs, search and the menu, and every documentation page)
    and publishes it to GitHub Pages, on pushes to `main` that change `site/`, `docs/` or the README
    and when `release.yml` starts it after a release. On pull requests `ci.yml` builds and tests it.
    CI's end-to-end tests skip changes that only touch `site/`.
  - `codeql.yml`: code scanning for TypeScript, Rust and the workflows, on pull requests,
    pushes to `main` and weekly.
  - `labeler.yml`: labels pull requests by files (`.github/labeler.yml`) and title type; the
    release notes group by those labels (`.github/release.yml`). Runs on `pull_request` (GitHub
    blocks `pull_request_target` on public repositories by default) and skips pull requests from
    forks, whose token can't add labels; it never checks out or runs the pull request's code.
  - Concurrency groups include `github.workflow`, so a called run and a push run of the same
    branch don't cancel each other; keep that when adding callable workflows.

## Security and privacy

- **No secrets in the repository**, ever: no tokens, keys, `.env` files or personal data. The
  Spotify Client ID is public by design but still belongs in `.env.local` (git-ignored) or the
  in-app setup, not in code. CI's optional `SPOTIFY_CLIENT_ID` is a repository variable, not a
  secret.
- **PKCE only, no client secret.** Never add a server, proxy or secret to the sign-in.
- **Least-privilege scopes:** `SCOPES` in `spotify/auth.ts` asks only for what a feature uses
  (`streaming` and `user-read-email` only in the browser build, because Spotify's Web Playback
  SDK refuses a token without them; Statsify never reads the address).
  `playlist-modify-private` saves instant playlists and adds to private and collaborative playlists, `playlist-modify-public` only adds
  songs to the user's own public playlists (Statsify never creates or publishes a public one),
  and `user-library-modify` likes and unlikes songs. Adding a scope needs a feature that uses it
  and the shared "sign in again" prompt for older sign-ins; `e2e/security.spec.ts` checks the
  list.
- **The user's data stays on their device.** No telemetry, analytics or crash reporting. Network
  traffic goes only to Spotify (API, accounts, CDNs, embeds), for lyrics LRCLIB with song
  metadata only, and in the desktop app GitHub, which the shell asks for the latest version (the page
  can't reach it, so neither CSP names it). Lyrics can be switched off. Don't add new hosts without updating both CSPs and
  explaining why.
- **Redaction:** anything that could carry a secret must pass through the developer log's
  sanitiser (`lib/redact.ts`); new secret-bearing parameter or field names go into its lists (with a
  test in `lib/redact.test.ts`).
- **Untrusted input** from Spotify, LRCLIB, imports, storage and IPC: render as text only (no
  `dangerouslySetInnerHTML`), validate types and sizes, open only `https:` and `spotify:` links
  (`isSafeExternalUrl`), neutralise CSV formulas, keep parsers linear-time with limits, and cap
  response bodies while they are read (not after). Lookups keyed by names from outside (artists,
  songs) use a `Map` or an `Object.create(null)` table, so "constructor" or "__proto__" is just a
  name.
- **Desktop:** least-privilege capabilities (add the narrowest permission for a new Tauri API,
  remove unused ones), commands validate all input, the loopback listener's checks stay intact.
  `app-state.json` holds the sign-in's tokens like localStorage does: only the user can read it,
  and the developer log records which keys were saved or read, never their values.
- **Data exports** hold far more than listening: a file whose name says it is private is never
  opened, only what the user chose is kept, and the developer log gets its size, never its contents.
- Fixtures, tests and screenshots use the demo or the fake API, never real listening history.
- Report vulnerabilities privately ([SECURITY.md](SECURITY.md)).

## Recipes

### Add a page

1. Create `app/pages/<Name>.tsx` with a default export. Use `Page` (sets the document title, which
   is announced on navigation) / `PageHeader` (the page's one `h1`, focused on navigation; no
   `eyebrow` over it, which would only repeat it or the sidebar: the Overview's is the date) /
   `Section` from `components/ui/Layout.tsx`.
2. Get data through a hook in `spotify/queries.ts` (add an endpoint function in `endpoints.ts`
   returning normalised types, and a query with a session-scoped key), or from `useHistory` for
   history data. Handle loading, empty and error states.
3. If it calls a new Spotify endpoint, answer it in `spotify/demo/api.ts` (raw Spotify shape) and
   in `e2e/mock-spotify.ts`.
4. Add its loader to `pages` and its path to `BY_PATH` in `routes.ts` (and to `LIKELY_NEXT` if
   people often open it next), a `lazy(pages.<name>)` route in `App.tsx` inside the
   session-guarded children, and a nav entry in `components/layout/nav.ts` (and `MOBILE_TABS`, or
   the `g` shortcuts in `components/layout/useShortcuts.ts` plus the entry's `keys`, if it
   deserves one).
5. Add the route to `ROUTES` in `e2e/helpers.ts` (`app.spec.ts` checks that it renders with no errors,
   axe-clean and without horizontal scroll, at every size) and spec its behaviour.

### Add a setting

1. Add the field to `Settings`, `DEFAULT_SETTINGS` and `sanitizeSettings` in `settings/store.ts`
   (validate type and range). Leave the store's `version` alone; a value that changes meaning
   gets a new field ([Naming and files](#naming-and-files) says why).
2. Add the control to its group in `pages/Settings.tsx` (or `components/settings/` for the Account
   and Data groups, the theme and the accent pickers), using `SettingRow` from
   `components/settings/SettingsLayout.tsx` and `Switch`, `Segmented`, `Slider` or `Select` from
   `components/ui/Controls.tsx`, with a label and a short description. Add the label to
   `components/settings/settingsIndex.ts`, with other words people would look for it by: the search
   finds it there, and links to it (`/settings#interface-size`).
3. Read it with `useSettings((s) => s.field)`. Appearance settings are applied in
   `settings/apply.ts` (data attribute or CSS variable on `<html>`); if they must apply before first
   paint, extend `index.html`'s inline script and its allow-lists too.
4. Test `sanitizeSettings` in `settings/store.test.ts`, and the visible behaviour in an e2e
   spec.

### Make a page customisable

1. Give each section an id (`^[a-z0-9-]{1,24}$`, kept for good: saved layouts use it) and a title,
   and list every section the page knows, in their default order, in a module constant.
2. Add the page to `SectionsPage` (`settings/layout.ts`), `SECTION_PAGES` (`settings/pageOptions.ts`)
   and `CUSTOMISE_NAMES` (`components/customise/editing.ts`).
3. Render the sections with `<CustomisableSections page="…" sections={[…]} defaults={ALL} />`
   (pass only those on the page now: one that shows only at times keeps its place while away), and
   put `<CustomiseButton page="…" />` in the `PageHeader` actions. Put anything that must stay
   first (a summary) outside it. A section that isn't a `Section` takes its spacing
   (`mt-10 first:mt-0 lg:mt-12`), so it sits alike in any order. A page too long to scroll through gets
   `<SectionLinks>` above them, with the same three props. For View options on a song list or
   a page of cards, use `SongViewOptions` or `CardViewOptions` (`components/pageOptions/`); for
   other choices, `ChoiceMenu`.
4. Test it end to end: move, hide and show a section, the layout kept after a reload, and the
   page's axe check in customise mode.

### Add a widget

1. Add its type and name to `WIDGET_TITLES` (`settings/layout.ts`; types are kept for good: saved
   layouts use them), to `REPEATABLE_WIDGETS` if the page may hold it more than once, and its options to
   `WIDGET_OPTIONS` (`settings/layout.ts`) if it takes Range, Rows or a playlist.
2. Write it as `components/widgets/<Name>Widget.tsx` taking `WidgetProps`: a `Section` whose `id` is
   the widget's id (two of a kind need two headings), its options from `props.options` (never
   `widget.options`), and its loading, empty and error states; a history widget goes inside
   `HistoryGate`. Pure figures go in `analytics/`, with tests.
3. Register its component in `EXTRA_WIDGETS` (`extraWidgets.ts`). Only a widget of the default Overview is imported by the registry itself:
   that code loads with the page, at start-up.
4. Describe it in `catalog.ts`: what it shows, where its data comes from, an icon (one the app
   starts with or nothing else uses) and its widths, the one it's added with first.
5. Any new Spotify call needs a demo answer (`spotify/demo/api.ts`) and a mock one
   (`e2e/mock-spotify.ts`). Test it in `e2e/widgets.spec.ts`: the gallery's list and the "every
   widget" test (drawn, axe-clean), and its options after a reload.

### Add a desktop command

1. Write `#[tauri::command]` in the relevant `src-tauri/src/` module. Validate every argument,
   return `Result<T, String>`, and make it `async` with `spawn_blocking` if it does any I/O or
   waits. Register it in `with_commands` in `lib.rs` (take `AppHandle<R>` / `WebviewWindow<R>`
   generic over `R: Runtime`, so the IPC tests can call it), and add it to the list in
   `tests/every_command_ipc.rs`.
2. Call it from the UI through a function in `lib/platform.ts` (or a module using
   `invokeDesktop`) that degrades in the browser; summarise large arguments in `summarizeArgs`
   so the developer log stays small and private.
3. Answer it in `e2e/fake-desktop.ts`'s `handle()` (unknown commands are rejected and listed).
4. Test it through the IPC layer like `src-tauri/tests/history_ipc.rs`, with the helpers in
   `tests/common/` (the exact argument shapes the UI sends), plus unit tests for the logic.
5. If the UI needs a new Tauri core or plugin API (not your command), add the narrowest permission
   to `capabilities/default.json` (or, for one system only, a capability with `platforms`, like
   `capabilities/macos.json`). Update the command table in this file.

## Definition of done

A change is done when:

- [ ] `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` pass (`npm run check`).
- [ ] `npm run e2e` passes when the change can affect the UI, including the axe checks.
- [ ] Rust changed: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and
      `cargo test` pass in `src-tauri/`.
- [ ] New behaviour has tests at the right level; a bug fix has a test that fails without it.
- [ ] Loading, empty and error states, keyboard use, screen readers, reduced motion, every theme
      and phone to desktop sizes are handled; demo mode still works.
- [ ] No secrets, personal data or new network hosts slipped in; anything secret-bearing is
      redacted in the developer log.
- [ ] Docs match the code: the page in `docs/` for what changed (user-visible behaviour, and
      `docs/troubleshooting.md` for a new message), which is the website's page too; README and
      `site/index.html` when a headline feature or the set-up changes; `docs/DEVELOPMENT.md`
      (set-up, commands, CI),
      `docs/DATABASE.md` (schema), `docs/RELEASING.md` (the release pipeline), and this file
      (architecture, commands, conventions).
- [ ] Commits follow the [commit style](CONTRIBUTING.md#commits) on a `feature/<name>` branch.

## Performance budget

Statsify should stay light: it often runs all day in the tray. Measured for 1.0, and again for 1.4.0 (Chromium and
Linux; check again when you touch these paths):

| What                              | Budget                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| Initial JS (gzip)                 | about 202 KB for the landing page in 10 files: the start-up code is one file (`codeSplitting`'s `$initial` group in `vite.config.ts`), so a slow connection isn't one round trip per sliver; pages, dialogs, the list virtualiser and the kept playlists load on demand, prefetched on hover and once when idle. Opening the Overview takes about 238 KB in 26 files with its page and the full-screen player; the same with album colours or the daily releases check on, and a kilobyte more with a tint (`tint.ts`, 27 files) or a playlist as the start page (28 files), whose page options come as one file (the `pageOptions` group). An e2e test fails above 240 KB or 30 files for each, or if start-up fetches customise mode, the extra widgets, New releases' code, View options or the lyrics view. An Overview with every widget: about 279 KB in 44 files |
| JS heap after visiting every page | about 12 MB after garbage collection, browsing inside the app with every widget on the Overview and New releases (1.3.0: 9.3 MB; an e2e test fails above 30 MB) |
| Playing, window hidden            | nothing every second: progress clocks pause while hidden, so only the 30 s poll renders: 23 updates in ten minutes, as in 1.3.0, with album colours, the daily releases check and every widget (an e2e test fails at 40); nothing on `<html>` changes, and Spotify is asked only for the player and the history sync (about 22 requests), never for an artist's releases |
| History in memory                 | at most 19 bytes per play (checked in tests)                                         |
| Full Insights on 300k plays       | about 0.3 s, a section at a time in a deferred render so controls stay responsive    |
| 10,000-track playlist             | about 20 rows in the DOM (virtualised); first rows in about 1.3 s, 0.65 s once kept; all of them in about 35 s (200 requests, at most 160 in 30 s) |
| 1,000 playlists, CPU slowed four times | the Library's first cards in about 0.1 s and all in 2.5 s, nothing holding the page up for much over 0.1 s (0.8 to 1.6 s in one go before); a key in the filter redraws only the cards it brings |
| Scrolling, CPU slowed four times  | none of Chromium's compositor frames dropped on most runs of any page, about 3 % flinging a 10,000-track playlist (13 % and 40 % on that playlist before `<main>` had its layer) |
| Unchanged playlist, reopened      | one request (its details); no song pages                                             |
| Network in use                    | touring every page, 2.5 s each: about 47 requests, at most 8 in a second and 23 in 30 s; opening the Overview: 6 to 8. A second start asks nothing for the top artists, an artist or an album still fresh |
| Network while idle                | one player poll every 5 s visible, 30 s hidden; the queue every 30 s while it shows and music plays; history sync every 10 min; New releases at most one request a second while visible, 600 a day |
| Desktop release binary            | about 6 MB on Linux with Tauri 2.13 (LTO, `opt-level = "s"`, stripped)               |
| Idle CPU                          | effectively zero once the UI settles: 50 to 70 ms of main-thread work in 30 quiet seconds on the default Overview (1.3.0 the same), 70 to 100 ms with every widget (an e2e test fails at 0.3 s, waves off); WebGL waves at most 24 fps, paused when hidden |

## Gotchas

- Use `127.0.0.1`, never `localhost`, for dev URLs and redirect URIs.
- Write storage through `appStorage` (or `writeJSON` / `removeKey`), not `localStorage`: a key
  written directly isn't copied on desktop and is lost with the WebView's storage.
- Tauri includes `src-tauri/windows/installer-hooks.nsh` near the top of its installer script,
  before `PRODUCTNAME` and the rest are defined: keep everything in it inside the hook macros.
- `cargo` builds need `dist/index.html` to exist (see Commands).
- `package.json` pins `playwright-core` to `@playwright/test`'s version (`"$@playwright/test"` in
  `overrides`), so bumping `@playwright/test` (by hand or by Dependabot) moves both.
- `package.json` has two TypeScripts: `@typescript/native` (7) checks the types, `typescript` (6)
  is for ESLint ([why, and how to update them](docs/DEVELOPMENT.md#two-typescript-versions)).
- Not every file is Prettier-formatted yet; format files you add, but don't reformat whole files
  you only touch lightly.
- In CSS, write a `-webkit-` property before its unprefixed twin: written after it, the build's
  minifier drops the unprefixed one, and Chromium (WebView2) ignores some `-webkit-` ones, such as
  `-webkit-backdrop-filter`.
- `IS_DESKTOP` is decided once at start-up; a Tauri bridge appearing later is ignored on purpose.
- The bundle identifier in `tauri.conf.json` decides where users' data lives; never change it.
- `acceptFirstMouse: true` on the Mac window: the first click on an inactive window acts on the
  page too (like Windows), in exchange for dragging an inactive window by its title bar in one go
  (tauri#4316). Keep it unless that click-through causes trouble.
- `tauri.macos.conf.json` is merged over `tauri.conf.json` as a JSON merge patch (RFC 7396), which
  replaces arrays whole: it repeats the entire `main` window. Change a window setting in both
  files (`scripts/tauri-config.test.ts` fails if they drift apart beyond the Mac keys).
- Changing the history schema or the binary load format needs matching changes in
  `src-tauri/src/history.rs`, `app/history/sqlite.ts`, their tests and `docs/DATABASE.md`.
