# Lyrics and full screen

## Lyrics

Press <kbd>L</kbd> (or the microphone button in the player bar) to open the playing song's lyrics, and
again to go back. They're also on the **Now playing** page and in the full-screen player.

Synced lyrics light up word by word as they're sung (using real word timing when the song has it;
otherwise words are spread across each line) and scroll by themselves. Click a line to jump there. On
the Lyrics page, scrolling by hand or moving to a line with <kbd>Tab</kbd> stops the scrolling, so the
line you're on stays put; **Back to current line** picks it up again.

### Timing

If a song's lyrics run early or late, nudge them with **−** / **+** next to the lyrics, 0.1 s at a
time: that's saved for that song only, and the button between them resets it. The default for every
song is in **Settings → Lyrics → Default timing**.

### Where they come from

Spotify's API has no lyrics, so Statsify looks them up on [LRCLIB](https://lrclib.net), a free,
community-built lyrics database. The lookup sends the song's title, artist, album and length, never
anything about you. Answers are kept on this device (lyrics for 30 days, "no lyrics" for 3).

Turn lyrics off with **Settings → Lyrics → Show lyrics**; nothing is looked up then.

When there are none to show, Statsify says why:
[Troubleshooting](troubleshooting.md#lyrics) explains each message.

## Full screen

Press <kbd>F</kbd> (or the full-screen button in the player bar) for the full-screen player, over
flowing waves in the colours of the song that's playing. Pick a view at the top left, or press:

- <kbd>C</kbd>: **Cover**, big album art with the controls.
- <kbd>L</kbd>: **Lyrics**, large and synced, with the controls underneath.
- <kbd>B</kbd>: **Both**, the cover on the left and the lyrics on the right.

It opens on the view you used last. When a song has no lyrics (none found, an instrumental, lyrics
turned off, or the lookup failed), **Lyrics** and **Both** show the cover instead, with a short note
saying why and, where it helps, a button: **Add them on LRCLIB**, **Turn on lyrics** or **Try again**.
Your view stays chosen, so the next song with lyrics shows them again.

### Getting in and out

- <kbd>Esc</kbd> or <kbd>F</kbd> closes the player. The window goes full screen with it; **Show the
  window frame** (top right) keeps the player but brings back the title bar.
- <kbd>F11</kbd> makes the whole app full screen, and <kbd>Esc</kbd> leaves.
- On a Mac, <kbd>⌃</kbd> <kbd>⌘</kbd> <kbd>F</kbd> or the green button does both. <kbd>Esc</kbd>
  closes the player but leaves the window full screen, as in other Mac apps.

### With a see-through window

The app itself is hidden while the player is open, so only the player and what's behind the window
show. The player sits on the same glass as the app, tinted by the song's colours when **Album colours
when see-through** is on, and neutral otherwise (or with nothing playing).

In the desktop app a full-screen window is always solid (it turns solid just before the window grows):
Windows can't keep a see-through window that fills the screen steady (it flickers), has no frame to
draw Mica or Acrylic in, and there's nothing behind it to see. It then looks as it does with
**See-through** off: your **Album colour background** choice (the song's colours, by default), never a
plain dark page, and the same whether Statsify is the active window or you're working in another one.
The [window material](customising.md#window-material) comes back when you leave full screen.
