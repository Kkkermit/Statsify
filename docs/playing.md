# Playing music

Statsify is a remote control for Spotify. The music plays in the Spotify app (on this PC, or any
phone, speaker or console you pick), and Statsify tells it what to play. Playback control needs
Spotify Premium; without it you still get every stat, 30-second previews and **Open in Spotify**.

## Spotify starts hidden, on its own

You don't need to open Spotify's window. In the desktop app:

1. Press **Play**: in the player bar, with the <kbd>Space</kbd> key, from the tray icon, or on any
   song, album or playlist.
2. If nothing is playing on this PC, the player bar shows "Starting Spotify in the background…".
   Statsify starts the Spotify app minimised to the tray (no window appears).
3. When Spotify comes online (usually 3–10 seconds), playback moves to it and your music starts. If a
   song stopped partway last time, it carries on from there.

You can also start it without playing: the devices button in the player bar (its icon is the device
in use, or a screen and a speaker when there's none) → **Start Spotify in the background**.

Statsify only starts Spotify when there's nothing to play on this PC, and only for things that mean
"play something": Play, Next, Previous, or playing a song, album or playlist. Pause, volume, seeking
and shuffle never start it. If Spotify is already running (for example signed out, or still starting),
Statsify doesn't start a second copy; it waits for it instead. Pressing Play several times while it
starts does one thing, not one per press. A song you chose already shows in the player bar while Spotify
starts; **Pause** then calls it off.

To turn this off: **Settings → Stats & playback → Start Spotify in the background**. Then Play shows
"No active Spotify device" with buttons to open Spotify or choose a device instead.

If it doesn't start, see [Troubleshooting](troubleshooting.md#playing-music).

### On each system

- Spotify's window may flash briefly the first time on some setups (for example right after a Spotify
  update). Statsify never brings it to the front on purpose.
- **Windows:** the Microsoft Store version of Spotify is started through its Windows app alias.
- **macOS:** Statsify uses `open -g -j`, which starts Spotify hidden in the background.
- **Linux:** it starts `spotify` from your PATH, the Flatpak or the Snap.

## Playing on another device

If you're listening on your phone or a speaker, Statsify keeps controlling that. To move music to
another device at any time, use the devices button in the player bar. Statsify picks this PC first
when it has to choose.

## Up next and the queue

**Queue** in the player bar, or <kbd>Q</kbd>, shows what plays next: songs you added first, then the
rest of the playlist or album. On a phone, open **Now playing** and choose **Queue**.

- **Where it shows:** on the right, beside the page, where it stays open while you move around. The
  button in its header moves it to a window instead, and back; so does **Settings → Stats & playback →
  Queue**. A Statsify window under 1280 px wide has no room beside the page, so there it always opens
  as a window.
- **Add songs:** **⋯ → Add to queue** on any song, or next to **Open in Spotify** on an album's page
  for the whole album.
- **Skip ahead:** choose a song in the list. The playlist carries on after it, as in Spotify, even if
  you queued something on another device meanwhile. Each song passed over counts as a skip on your
  Spotify device, as pressing Next would, and songs you added before it leave the queue.
- **Keep it:** **Save** makes a private playlist of the song playing and what's in the list.

Spotify only tells apps the next 20 songs, and doesn't let them remove or reorder what's in the
queue: do that in the Spotify app, and Statsify shows the change.

## Good to know

- **Your press shows at once.** Statsify shows the song you chose before Spotify has answered, and goes
  back to the one still playing if Spotify refuses. Where only Spotify knows which song comes (a shuffled
  playlist, say), the button you pressed turns a ring until it plays.
- **Previous** goes back a song in the first few seconds of one (a song you skipped partway picks up
  where it stopped, with **Start over**). Later, or on the first song of a playlist, it starts the
  song again, as in Spotify's own apps.
- **Greyed-out controls** are ones Spotify won't allow right now: skipping during an ad, shuffle on a
  podcast, or anything on a device Spotify doesn't let other apps control (some speakers and TVs).
- **During an ad** (without Premium) Statsify says so. Your song shows again a few seconds after it.
- **Songs pick up where they stopped:** a song you skipped or that stopped when Spotify closed carries
  on from that point the next time it plays, with a **Start over** button. Turn it off with **Settings
  → Stats & playback → Resume songs where they stopped**.
- **Statsify in the tray:** **Settings → Stats & playback → Keep running in the tray** lets you close
  Statsify's window and keep the play/pause/next controls in the tray. On a Mac it's **Keep running in
  the menu bar**, and the Dock icon brings the window back too.

Two settings in the Spotify app help as well:

- **Faster starts:** let Spotify open hidden when you log in, with _Settings → Startup and window
  behaviour → Open Spotify automatically after you log into the computer → Minimized_. It's then
  always ready in the tray.
- **Close to tray:** _Close button should minimise the Spotify window_ keeps it running if you ever
  open and close its window.

## In a browser

The browser version of Statsify can't start apps on your PC. It can play in the browser tab itself
(Chrome, Edge or Firefox): devices button → **Play in this browser**. The desktop app can't do that,
because Spotify's protected audio needs a browser component (Widevine) that the desktop app's WebView
doesn't include, which is why it starts the Spotify app instead.

Spotify's web player checks one permission the rest of Statsify doesn't use: your account's email
address (Statsify never reads it). If you signed in before Statsify asked for it, **Play in this
browser** offers to sign in again first.
