# Statsify user guide

How to use Statsify day to day. For installing it and the one-time Spotify setup, see the
[README](../README.md). If something doesn't work, see [Troubleshooting](#troubleshooting).

- [Playing music](#playing-music): [starting Spotify](#spotify-starts-hidden-on-its-own),
  [the queue](#up-next-and-the-queue), [if it doesn't start](#if-it-doesnt-start),
  [in a browser](#in-a-browser)
- [Your listening history](#your-listening-history): [importing](#importing-your-spotify-data),
  [the rest of your export](#the-rest-of-your-export), [the stats pages](#the-stats-pages),
  [backing up and deleting](#backing-up-exporting-and-deleting)
- [Your library](#your-library): [songs](#songs), [playlists](#playlists), [artists](#artists),
  [pins and folders](#pinned-playlists-and-folders), [new releases](#new-releases),
  [instant playlists](#instant-playlists)
- [Lyrics](#lyrics) and [full screen](#full-screen)
- [Make it yours](#make-it-yours): colours, the see-through window and [your layout](#your-layout)
- [Keyboard, charts and other details](#keyboard-charts-and-other-details):
  [shortcuts](#keyboard-shortcuts), [on a Mac](#on-a-mac)
- [Your account](#your-account): [changing your Client ID](#changing-your-client-id)
- [Installing, updating and uninstalling](#installing-updating-and-uninstalling)
- [Troubleshooting](#troubleshooting) and [the developer log](#the-developer-log)

## Playing music

Statsify is a remote control for Spotify. The music plays in the Spotify app (on this PC, or any
phone, speaker or console you pick), and Statsify tells it what to play. Playback control needs
Spotify Premium; without it you still get every stat, 30-second previews and "Open in Spotify".

### Spotify starts hidden, on its own

You don't need to open Spotify's window. In the desktop app:

1. Press **Play**: in the player bar, with the <kbd>Space</kbd> key, from the tray icon, or on any
   song, album or playlist.
2. If nothing is playing on this PC, the player bar shows **"Starting Spotify in the
   background…"**. Statsify starts the Spotify app minimised to the tray (no window appears).
3. When Spotify comes online (usually 3–10 seconds), playback moves to it and your music starts.
   If a song stopped partway last time, it carries on from there.

You can also start it without playing: the devices button in the player bar (its icon is the device
in use, or a screen and a speaker when there's none) → **Start Spotify in the background**.

Statsify only starts Spotify when there's nothing to play on this PC, and only for things that mean
"play something": Play, Next, Previous, or playing a song, album or playlist. Pause, volume, seeking
and shuffle never start it. If Spotify is already running (for example signed out, or still
starting), Statsify doesn't start a second copy; it waits for it instead. Pressing Play several
times while it starts does one thing, not one per press. If you're listening on your phone or a
speaker, it keeps controlling that. To move music to another device at any time, use the devices
button.

To turn this off: **Settings → Stats & playback → Start Spotify in the background**. Then Play shows
"No active Spotify device" with buttons to open Spotify or choose a device instead.

### Up next and the queue

**Queue** in the player bar, or <kbd>Q</kbd>, shows what plays next: songs you added first, then the
rest of the playlist or album. On a phone, open **Now playing** and choose **Queue**.

- **Where it shows:** on the right, beside the page, where it stays open while you move around. The
  button in its header moves it to a window instead, and back; so does *Settings → Stats & playback →
  Queue*. A Statsify window under 1280 px wide has no room beside the page, so there it always opens
  as a window.
- **Add songs:** **⋯ → Add to queue** on any song, or next to **Open in Spotify** on an album's page
  for the whole album.
- **Skip ahead:** choose a song in the list. The playlist carries on after it, as in Spotify, even if
  you queued something on another device meanwhile. Each song passed over counts as a skip on your
  Spotify device, as pressing Next would, and songs you added before it leave the queue.
- **Keep it:** **Save** makes a private playlist of the song playing and what's in the list.

Spotify only tells apps the next 20 songs, and doesn't let them remove or reorder what's in the
queue: do that in the Spotify app, and Statsify shows the change.

### Tips

- **Faster starts:** let Spotify open hidden when you log in. In Spotify: *Settings → Startup and
  window behaviour → Open Spotify automatically after you log into the computer → Minimized*. It's
  then always ready in the tray.
- **Close to tray:** in Spotify's settings, *Close button should minimise the Spotify window* keeps it
  running if you ever open and close its window.
- **Statsify in the tray too:** *Settings → Stats & playback → Keep running in the tray* lets you
  close Statsify's window and keep the play/pause/next controls in the tray. On a Mac it's *Keep
  running in the menu bar*, and the Dock icon brings the window back too.
- **Previous** goes back a song in the first few seconds of one (a song you skipped partway picks
  up where it stopped, with **Start over**); later, or on the first song of a playlist, it starts
  the song again, as in Spotify's own apps.
- **Greyed-out controls** are ones Spotify won't allow right now: skipping during an ad, shuffle
  on a podcast, or anything on a device Spotify doesn't let other apps control (some speakers and
  TVs).
- **Songs pick up where they stopped:** a song you skipped or that stopped when Spotify closed
  carries on from that point the next time it plays, with a **Start over** button. Turn it off with
  *Settings → Stats & playback → Resume songs where they stopped*.

### If it doesn't start

| What you see | What to do |
| --- | --- |
| "Spotify isn't installed on this PC" | Install the Spotify desktop app from [spotify.com/download](https://www.spotify.com/download/) or the Microsoft Store, sign in once, then press Play again. Or choose another device. |
| "Spotify started but hasn't come online" | Spotify is probably waiting for you to sign in or update. Click **Open Spotify**, sign in, and close its window; next time it will start hidden. Also check you're online. |
| "No active Spotify device" | Background start is off, or this isn't the desktop app. Open Spotify, or use the devices button to pick a phone or speaker. |
| "Playback control needs Spotify Premium" | Spotify only lets Premium accounts be controlled by other apps. |
| "Can't reach Spotify. Check your connection." | Statsify can't reach Spotify's servers. Check you're online; it keeps trying. |
| Music plays on the wrong device | Use the devices button to move it. Statsify picks this PC first when it has to choose. |
| A device is greyed out: "can't be controlled from here" | Spotify doesn't let other apps control some devices (some TVs, cars and speakers). Start the music on it from Spotify itself, or pick another device. |

Notes:

- Spotify's window may flash briefly the first time on some setups (for example right after a
  Spotify update). Statsify never brings it to the front on purpose.
- The Microsoft Store version of Spotify is started through its Windows app alias. If Statsify says
  Spotify isn't installed though you have the Store version, turn its alias on in Windows (*Settings
  → Apps → Advanced app settings → App execution aliases*), or install Spotify from spotify.com.
- On macOS Statsify uses `open -g -j` (starts Spotify hidden in the background); on Linux it starts
  `spotify` from your PATH, the Flatpak or the Snap.

### In a browser

The browser version of Statsify can't start apps on your PC. It can play in the browser tab itself
(Chrome, Edge or Firefox): devices button → **Play in this browser**. The desktop app can't do that,
because Spotify's protected audio needs a browser component (Widevine) that the desktop app's
WebView doesn't include, which is why it starts the Spotify app instead.

Spotify's web player checks one permission the rest of Statsify doesn't use: your account's email
address (Statsify never reads it). If you signed in before Statsify asked for it, **Play in this
browser** offers to sign in again first.

## Your listening history

Spotify's API only shares your last 50 plays, and not how long you listened to each. Statsify
builds your full history from your Spotify data export and the plays it saves itself, and keeps it
on this device, separately for each account. Streams, All time and most of Insights are built from
it.

### Importing your Spotify data

1. Open **Import history** and choose **Privacy settings** (Spotify's privacy page).
2. Tick both and request them. **Account data** arrives within about 5 days: the last year of plays,
   and [more you can keep](#the-rest-of-your-export). **Extended streaming history** can take 30 days:
   every play since you joined, with skips, devices and countries.
3. Confirm the request in the email Spotify sends you. It only starts once you have.
4. Spotify emails you a link when each is ready. Download the `.zip` soon: the link expires.
5. Drop it on **Import history** as it is, or use **Choose files**. The `.json` files from inside it
   work too.

The files are read on this device; nothing is uploaded. You can import Account data now and the
extended streaming history when it arrives: plays in both are counted once and keep the extended
history's details (album, device, skips), and importing the same file again adds nothing.

You can open other pages while a long history is read. **Import complete** lists, for each file,
the new plays, podcast plays, plays you already had, and entries skipped because they had no song
or episode (ads, for example).

Importing waits until Spotify has said which account you're signed in to (the history is kept per
account); the page says so while it checks, and offers **Try again** if Spotify can't be reached.

### The rest of your export

**Account data** holds more than plays. After an import, **Also in your export** lists what it found,
and you tick what to keep. Nothing is kept unless you choose **Keep**, and Statsify works the same
without it.

| Part | What it adds |
| --- | --- |
| **Saved library** | Songs you saved but never played, and the songs and artists you've hidden |
| **Playlists** | How your playlists overlap, and which you've left alone |
| **Searches** | What you look for most and when, and past searches on the **Search** page |
| **Wrapped & Sound Capsule** | Spotify's own yearly and monthly recaps |
| **Taste profile** | How Spotify describes your taste, and whose listener it counts you as |
| **Join date & followers** | How long you've been on Spotify, and how many follow you |
| **Prompts & voice requests** | What you've asked Spotify for in words |
| **Podcast ratings & comments** | What you rated and wrote |
| **Ad interests** | What Spotify thinks you're into, used to choose your ads |

- **Where it shows:** **Insights → Spotify data**, once you've kept something; **Customise** moves or
  hides its sections. What you search for most is also offered on the empty **Search** page, an
  artist's page says how often you searched for them and whose listener Spotify counts you as, and the
  Overview has a **Saved, never played** widget to add.
- **Never played** compares what you saved with your listening history, so it needs the **Extended
  streaming history**. With Account data alone, which covers about a year, it says "Not played since"
  and the month your history starts. If your last import is more than a month old, it also says when it
  ends: import a newer export to bring it up to date. You can play those songs from there, or save them as a private
  playlist.
- **Wrapped** shows Spotify's minutes for the year next to those in your history. Yours are often
  higher: Wrapped stops counting weeks before the year ends.
- **Where it's kept:** on this device, for the account you're signed in to. It isn't sent anywhere.
- **What's never opened:** files about your payments, address, family plan, contact details, messages,
  customer service chats, precise location and Spotify for Artists. The import says which it left
  alone. Of your profile it reads only the date you joined, and of the people you follow, block and
  are followed by, only how many.
- **Changing your mind:** **Import history → Kept from your export** removes any part, or all of them.
  Your listening history stays. To add a part you left out, import the same file again.
- **A newer export:** a new library, set of playlists or ad interests replaces the one you kept; the
  rest adds to it. Statsify says so before you choose, in case the file is the older one.

Spotify doesn't document these files and changes them now and then. If Statsify can't make sense of
one, it says so and leaves it out: please [open an issue](https://github.com/Kkkermit/Statsify/issues/new/choose)
with the file's name, never the file itself.

### Plays Statsify saves itself

While Statsify is open or in the tray, it saves Spotify's recently played list: on start-up, when
you come back to the window, every 10 minutes and shortly after each song. **Streams** and
**Import history** show where your history is saved and when new plays were last saved; **Save new
plays now** does it at once.

Because Spotify only shares the last 50 plays without their length, a saved play counts as the
whole song, and if Statsify is closed while you play more than 50 songs, the oldest are missed.
Your next data export fills the gaps: an exported play replaces the saved one.

### The stats pages

A **stream** is a play of 30 seconds or more, as Spotify counts them. The "plays" in **Insights**
(the heatmap, calendar, devices, countries and sessions) are streams too: skips don't count.

- **Top charts:** Spotify's own ranking of your listening over the last **4 weeks**, **6 months** and
  **1 year**. Arrows on your top tracks compare each one's place with the next longer period. Albums
  are ranked from your top tracks, and **Genres & eras** adds release decades, how many tracks are
  explicit and how varied your artists are.
- **Top charts → All time:** Spotify's charts stop at a year, so this adds up your whole listening
  history: your first and latest listen, streams, listening time, days listened, longest streak and
  top genre, then your songs, artists or albums ranked any way you like, your genres by listening
  time, and your listening per year. To open Top charts on it, choose it in **Settings → Stats &
  playback → Default time range**.
- **Streams:** how much you listened in the last 24 hours, week, month, 6 months, year, all time or
  any dates, with every play listed. Rank songs, artists or albums by most or fewest streams or
  minutes, first or last listened, or name.
- **Recently played:** **Last 50** is what Spotify shares; **Saved log** shows the latest 300 plays
  in your listening history.
- **Insights → Listening history:** lifetime stats, a listening heatmap and calendar, records,
  habits, discovery, least played and forgotten favourites, year-by-year totals, and podcasts and
  audiobooks per show (kept apart from your music stats).
- **Insights → Taste profile:** what's on the rise, what you always come back to and what's fading
  out, from Spotify's top lists. It works without an import.
- **Insights → Spotify data:** what you kept of [the rest of your export](#the-rest-of-your-export).
- **Details:** select a song, artist or album in any ranking, or **Your listening stats** in a song's
  **⋯** menu, for its streams, time listened, rank, first and last listen, skips, streams over time
  and recent plays (and an artist's top songs and albums).

Genres come from Spotify, which tags artists rather than songs. For **All time**, Statsify looks up
your 50 most-played artists (a few at a time, remembered on this device), so the first visit can take
a few seconds to fill in.

### Backing up, exporting and deleting

- **Back up:** in the desktop app, your history (and what you kept of your export) is one SQLite file
  you can copy; [DATABASE.md](DATABASE.md#backups-and-moving-pcs) says where it is and how. In a
  browser it lives in the browser's storage for the site, so keep your Spotify export to import again.
- **Export:** **Import history → Export as CSV** saves a spreadsheet with a row for every time you
  played a song: when, for how long, the album, device and country, and whether you skipped it.
  **Streams → Export CSV** saves the period on screen. Podcasts and audiobooks aren't included.
- **Delete:** **Import history → Delete history** removes the imported and saved plays from this
  device. **Settings → Account → Sign out and erase data** does the same, removes what you kept of your
  export, and signs you out. It only erases once the history has loaded; if Spotify can't be reached
  it says so and keeps you signed in, so nothing is left behind that you think is gone. Neither changes
  anything in your Spotify account.

## Your library

### Songs

Every song has a **⋯** menu: **Your listening stats** (once you have a listening history), **Play
30-second preview**, **Add to queue**, **Save to Liked Songs**, **Add to playlist…**, **Go to
artist**, **Go to album**, **Open in Spotify** and **Copy link**.

- **Like a song:** the heart next to the song in the player bar (on wider screens), on the
  Overview's now-playing card and on **Now playing** saves the playing song to your Liked Songs;
  it's filled while the song is in them, and pressing it again removes it. For any other song, use
  its **⋯** menu. **Library → Liked songs** follows straight away.
- **Add to a playlist:** **Add to playlist** next to the heart on **Now playing**, or **⋯ → Add to
  playlist…** on any song. Pick one of your playlists (yours and collaborative ones: Spotify
  doesn't let anyone add to other people's), type to filter a long list (the cursor starts in the
  box), or choose **New playlist** to make a private one that starts with the song. **Open** in the
  message goes to the playlist. If Statsify has already loaded that playlist and the song is in it,
  it asks before adding it a second time.
- **Previews** play without Premium. **Settings → Stats & playback → Preview volume** sets how loud
  they are.
- **Search** looks through your top tracks, recent plays, playlists and folders first (**Include liked
  songs** adds those), then the whole Spotify catalogue. It finds Statsify's own pages and settings too:
  try "accent" or "heatmap".

### Playlists

A playlist's page has a search box, sorting (by playlist order, title, artist, album, date added or
duration, remembered for each playlist) and **Playlist stats**: its length, its most featured
artists, when its songs were released and when they were added.

Statsify only adds to playlists: it never removes or reorders songs in them, and never deletes one.

**Playlists open at once** after the first time, even after a restart: Statsify keeps the
playlists and Liked Songs you've opened (up to 25) on your device, shows them straight away, and
asks Spotify whether they've changed, downloading them again only if they have (or once a week).
Without a connection it shows the kept copy with a note that it may be out of date. They're removed
when you sign out, and **Settings → Data & about → Clear cache** removes them too.

### Artists

An artist's page starts with you: how high their songs are in your top tracks, how long you've
listened and since when, and your most played songs and albums of theirs. Select one for your stats,
or press play on its cover; the songs can be saved as a playlist too. **Songs you've liked** are the
ones in your Liked Songs, as Statsify last loaded them (open **Library → Liked songs** once for them
to show). Then come their albums and singles. **Customise** moves or hides any of these.

Spotify doesn't give apps an artist's top songs. For an artist you hardly know, Statsify shows some
of their songs from Spotify's search instead.

### Pinned playlists and folders

Spotify doesn't let other apps see the folders you make in the Spotify app, so Statsify has its
own (kept on this PC, for your account):

- **Folders:** **Library → Playlists → New folder**. Add playlists from a playlist's **⋯** menu →
  **Add to folder…**, or **Add to folder** on its page. Open a folder to see just its playlists, and
  rename, delete (its playlists stay) or pin it.
- **Pins:** up to four playlists or folders in the sidebar, under **Pinned**: **⋯ → Pin to
  sidebar** on a playlist, **Pin** on its page, or **Pin to sidebar** in a folder. A pinned folder
  opens in the sidebar (the arrow) to show its playlists. Hover a pin and open its **⋯** menu to
  unpin it.
- **Reorder pins:** in the expanded sidebar, drag a pin up or down or choose **Move up** or
  **Move down** in its **⋯** menu (no dragging needed; on touch screens the **⋯** is always shown).
  Anywhere, focus a pin and press <kbd>Alt</kbd> <kbd>↑</kbd> / <kbd>↓</kbd>. The order is
  remembered.
- **Open Statsify here:** in a pin's **⋯** menu (or the **⋯** next to **Open in Spotify** on a
  playlist, album or artist), makes Statsify start there (see [Your layout](#your-layout)).

### New releases

**New releases** (in the sidebar under Music, or <kbd>G</kbd> then <kbd>N</kbd>) shows the albums
and singles that the artists in your playlists, the artists you follow and your top artists have
put out lately, newest first, under **This week**, **Last week** and **Earlier**. Choose **Albums**
or **Singles & EPs**, and how far back to look (7, 14, 30 or 90 days). The play button on a cover
plays the album, the cover opens it, and the artist's name opens the artist. Releases found since
you last looked are marked **New**.

- **How it checks:** Spotify has no "new from my artists" list for apps, so Statsify asks for each
  artist's latest releases itself: up to 150 artists, most played first, one request a second, and
  only while Statsify is on screen, so the rest of the app stays quick and your Spotify limits
  aren't spent. The first check takes a few minutes (results show as they come); after that it
  checks once a day, with at most 600 requests a day. What it found is kept, so the page opens with
  it straight away. The line under the filters says how many artists were checked and when.
- **Check now** checks every artist again, at most every 15 minutes, or finishes a check that was
  cut short.
- **Check once a day:** while Statsify is open, it checks once a day by itself, a couple of minutes
  after it starts, once you've opened New releases. Turn it off at the bottom of the page.
- **If Spotify asks Statsify to slow down**, it takes a break and says when it carries on with the
  artists left: after 5 minutes, then 30 minutes, then 2 hours (longer if Spotify says so), and
  after that the next day. **Check now** carries on sooner. If artists couldn't be checked, it says
  how many, with **Try again**.
- What it found is kept on your device, for your account only, and removed when you sign out,
  erase this device's data or use **Settings → Data & about → Clear cache**.

### Instant playlists

Lists from your stats can become music in one click:

- **Insights → Listening history:** *Top tracks* (for the period you picked), *Forgotten
  favourites* (songs you played a lot but not in the last four months) and *Most skipped*.
- **Streams:** under *Your songs*, the first 50 in the order you chose for the period, so "top of
  March" is **Streams → Custom → March 1 to 31**, sorted by *Most streams*.
- **Top charts → All time** and **an artist's page:** the songs you've played most, ever or by that
  artist.

**Play** starts them now (up to 100 songs). **Save to Spotify** makes a private playlist in your
account, named after the list and period ("Top songs · March 2026"), and **Open** in the message
goes to it. Pressed again for the same songs, it asks before making a second one. Statsify only ever
creates private playlists.

## Lyrics

Press <kbd>L</kbd> (or the microphone button in the player bar) to open the playing song's lyrics,
and again to go back. They're also on the **Now playing** page and in the full-screen player.
Synced lyrics light up word by word as they're sung (using real word timing when the song has it;
otherwise words are spread across each line) and scroll by themselves. Click a line to jump there. On the Lyrics page, scrolling by hand or moving to a line with <kbd>Tab</kbd> stops the
scrolling, so the line you're on stays put; **Back to current line** picks it up again.

- **Timing:** if a song's lyrics run early or late, nudge them with **−** / **+** next to the
  lyrics, 0.1 s at a time: that's saved for that song only, and the button between them resets it.
  The default for every song is in **Settings → Lyrics → Default timing**.
- **Where they come from:** Spotify's API has no lyrics, so Statsify looks them up on
  [LRCLIB](https://lrclib.net), a free, community-built lyrics database. The lookup sends the
  song's title, artist, album and length, never anything about you. Answers are kept on this
  device (lyrics for 30 days, "no lyrics" for 3). Turn lyrics off with **Settings → Lyrics → Show
  lyrics**; nothing is looked up then.

When there are no lyrics to show:

| What you see | Why, and what to do |
| --- | --- |
| "No lyrics for this song yet" | LRCLIB doesn't have them: popular songs are well covered, less-known ones can be missing. **Add them on LRCLIB** opens the site; Statsify looks again after three days. |
| Lyrics that don't follow the music | LRCLIB only has plain lyrics (without timing) for this song, so they show as text. |
| "Instrumental" | LRCLIB lists the song as having no words. |
| "No lyrics for podcasts" | Lyrics are only looked up for songs. |
| "Couldn't load the lyrics" | LRCLIB couldn't be reached, was busy or took too long. Choose **Try again**. |
| "Lyrics are turned off" | Choose **Turn on lyrics**, or turn on **Settings → Lyrics → Show lyrics**. |

## Full screen

Press <kbd>F</kbd> (or the full-screen button in the player bar) for the full-screen player, over
flowing waves in the colours of the song that's playing. Pick a view at the top left, or press:

- <kbd>C</kbd>: **Cover**, big album art with the controls.
- <kbd>L</kbd>: **Lyrics**, large and synced, with the controls underneath.
- <kbd>B</kbd>: **Both**, the cover on the left and the lyrics on the right.

When a song has no lyrics (none found, an instrumental, lyrics turned off, or the lookup
failed), **Lyrics** and **Both** show the cover instead, with a short note saying why and, where
it helps, a button: **Add them on LRCLIB**, **Turn on lyrics** or **Try again**. Your view stays
chosen, so the next song with lyrics shows them again.

It opens on the view you used last. <kbd>Esc</kbd> or <kbd>F</kbd> closes it. The window goes full
screen with it; **Show the window frame** (top right) keeps the player but brings back the title
bar. <kbd>F11</kbd> makes the whole app full screen, and <kbd>Esc</kbd> leaves. On a Mac,
<kbd>⌃</kbd> <kbd>⌘</kbd> <kbd>F</kbd> or the green button does both (<kbd>Esc</kbd> closes the
player but leaves the window full screen, as in other Mac apps).

With a see-through window, the app itself is hidden while the player is open, so only the player
and what's behind the window show: the player sits on the same glass as the app, tinted by the
song's colours when **Album colours when see-through** is on, and neutral otherwise (or with
nothing playing). In the desktop app a full-screen window is always solid (it turns solid just
before the window grows): Windows can't keep a see-through window that fills the screen steady
(it flickers), has no frame to draw Mica or Acrylic in, and there's nothing behind it to see. It
then looks as it does with transparency off: your **Album colour background** choice (the song's
colours, by default), never a plain dark page, and the same whether Statsify is the active window
or you're working in another one. The window material comes back when you leave full screen.

## Make it yours

**Settings → Appearance**:

- **Theme:** Midnight, OLED black, Forest, Light or High contrast, or **Match system** for Midnight
  or Light following your system's dark or light mode.
- **Accent colour:** nine colours (Green, Teal, Blue, Purple, Pink, Red, Orange, Yellow, Mono), or
  **Custom** for any colour: the colour picker, the **Hue** slider, or type a hex code or red,
  green and blue values. Buttons, highlights, the logo, charts and heatmaps all follow it. Text in
  your colour is made a little lighter or darker where needed so it stays easy to read on every
  theme (Settings says when).
- **Accent from:** **Your colour** (above) or **Album**: buttons, highlights and charts take the
  colours of the song that's playing, changing as soon as the song does (or, when you skip
  through several, once you stop for a moment). Pausing keeps them. With nothing playing for a
  few seconds, or a black-and-white cover, your own accent comes back.
- **Background tint:** **Off**, **Your colour** (pick it, any colour but Mono) or **Album**: a
  hint of colour in the background, panels and borders, **Subtle**, **Medium** or **Strong**. Each
  theme keeps its light and dark, and text keeps its contrast: a tint that would cost some is
  softened. **Album** follows the song like the accent does, and with nothing playing (or a
  black-and-white cover) the background is the theme's own again. On a see-through window with
  album colours, the glass takes the song's colours and the panels the tint.
- **Chart colour:** charts and heatmaps in the accent, or in a colour of their own (made lighter
  or darker where needed so they stand out on every theme).
- **High contrast** keeps its own colours: no album accent and no background tint (Settings says
  so). Your accent and chart colour still apply, as bright as High contrast needs.
- **Interface size:** 75 % to 150 %, or <kbd>Ctrl</kbd> <kbd>+</kbd> / <kbd>−</kbd> /
  <kbd>0</kbd> in the desktop app (your browser's zoom does the same on the web).
- **Transparent background:** the window (or, on the web, the page) turns see-through, as much
  as the **Transparency** slider says; panels stay more solid so text is easy to read. With
  **Album colours when see-through** on, the song that's playing tints the glass softly in its
  cover's colours. With nothing playing, or a cover whose colours can't be read, the glass stays
  neutral. Every page is the same glass, the Lyrics page included (its blurred artwork shows when
  the window is solid), and so are the welcome and set-up pages before you sign in. **Frosted
  glass blur** blurs what shows behind the panels; turn it off for sharp glass.
- **Album colour background:** flowing waves in the playing song's colours behind the app,
  **In full screen** (the default), **Always** or **Off**. It isn't used with High contrast.
- **Performance mode** (**Motion & performance**): no frosted blur, no accent glow, and no
  decorative animation (the playing bars, the album-colour waves' motion, covers that follow your
  mouse), for battery and older graphics. Spinners still turn while something loads.
- **Covers that follow your mouse:** album covers (Now Playing, the full-screen player, album,
  playlist and artist pages, and a little in the cover grids) lean toward the pointer with a soft
  sheen. They stay still with **Motion & performance → Animations: Reduced** (or your system's
  reduce-motion setting), in **Performance mode** and on touch screens.
- **Window material** (Windows desktop app, with **Transparent background** on): what Windows
  draws behind the see-through window.
  - **Clear:** the apps and wallpaper behind the window, as they are.
  - **Acrylic:** the same, frosted. Needs Windows 11 (Windows 10 has an older Acrylic that can lag
    while you drag the window).
  - **Mica:** a soft tint from your wallpaper; the apps behind aren't visible. Windows 11 only.

  The material looks the same whether Statsify is the active window or not: on its own, Windows
  turns Mica and Acrylic into a flat, dark colour as soon as you click another app or another
  monitor, so Statsify keeps them drawn (the thin window border keeps its active look too). It
  stays put while you drag or resize the window, maximise it, move it to another monitor, or
  minimise and restore it. **Full screen** (<kbd>F11</kbd> or the full-screen player) is always
  solid, whatever the material: a full-screen window has no frame for Windows to draw Mica or
  Acrylic in, and a see-through one that fills the screen isn't drawn steadily. Leaving full screen brings the material
  back. The material is light or dark to match Statsify's theme (with **Match system**, Windows'
  own light or dark setting). **Performance mode** turns the material off (the window stays
  see-through, like Clear).
  If Windows' own **Settings → Personalisation → Colours → Transparency effects** is off, or
  battery saver turns it off, Windows shows a plain colour instead of Mica or Acrylic.
  macOS and Linux have no window materials, so the setting isn't shown there.

**Settings → Data & about → Reset appearance** goes back to Midnight with the green accent, and
turns album colours, the tint and the chart colour off.

### Your layout

Statsify remembers how you lay it out on each device (a layout on your laptop doesn't change your
phone's).

- **Customise the Overview:** **Customise** at the top of the Overview (or **Settings → Layout →
  Customise Overview**). Each widget gets a header with a **⋯** menu:
  - **Move** a widget by dragging its header (mouse or pen), from its menu (**Move up**, **Move
    down**, **Move to top**, **Move to bottom**), or by pressing <kbd>Alt</kbd> <kbd>↑</kbd> /
    <kbd>↓</kbd> on its **⋯** button. Half-width widgets sit side by side, in the order you read
    them. On a touch screen, use the menus.
  - **Width:** **Full width** or **Half width** (Key stats always takes the whole width). Two
    half-width widgets next to each other share a row on a wide screen; on a phone, a tablet or a
    large interface size they sit one under the other.
  - **Rows:** **6 rows** or **10 rows**, for Top tracks, Recently played, New releases, Top albums
    and Playlist.
  - **Range:** **Last 4 weeks**, **Last 6 months** or **Last year**, for Top tracks, Top artists,
    Top genres and Top albums. A widget's name says its period when it isn't 4 weeks ("Top tracks
    · 6 months").
  - **Choose another playlist…** for a Playlist widget.
  - **Remove** takes a widget off the page (the message that says so has **Undo**).
  - **Add widget** in the bar at the top lists the widgets the page doesn't have yet, each with what
    it shows and where its data comes from. Top tracks, Top artists, Top albums and Playlist can be
    there more than once; a second chart starts on a period the page doesn't show yet. A widget goes
    at the end of the page, and its **⋯** button takes focus, ready to move it. The Overview holds
    up to 16 widgets.

  The widgets:

  | Widget | What it shows |
  | --- | --- |
  | **Now playing** | The song playing, with its controls (or a way to start your top tracks) |
  | **Key stats** | Listening time, plays, top artist and streak over 30 days (from Spotify without an imported history) |
  | **Top tracks**, **Top artists** | Spotify's top lists for the period you choose |
  | **Recently played** | Your latest plays on any device |
  | **Listening clock** | The hours you listen most |
  | **New releases** | The newest albums and singles from your artists (see [New releases](#new-releases)) |
  | **Pinned** | Your pinned playlists and folders |
  | **Playlist** | A playlist you choose, with **Play** and **Shuffle**; the copy kept on this device shows at once |
  | **This week** | Monday to today next to the same time last week, and day by day (needs your listening history) |
  | **On this day** | The song you played most on today's date in earlier years (needs your listening history) |
  | **Top genres** | The genres of your top artists |
  | **Top albums** | Albums ranked from your top tracks |
  | **Quick links** | Big links to your pages, in your sidebar's order |
  | **Saved, never played** | Songs you saved but never played (needs [the rest of your export](#the-rest-of-your-export)) |

  Widgets that need your listening history suggest importing it until there is one. A widget that
  can't be shown (its part of the app couldn't be downloaded, say) says so with **Try again** and
  **Remove from Overview**, and the rest of the page carries on. With every widget removed, the
  Overview offers **Customise** and **Restore default**.
  - **Reset to default** brings back the Overview as it came (with **Undo**), **Cancel** undoes
    everything since you chose Customise, and **Done** (or <kbd>Esc</kbd>, or going to another page)
    keeps your changes. They're saved as you make them.
- **The sidebar:** **Settings → Layout → Sidebar** lists each group's pages: put them in another
  order (drag, the **⋯** menu, or <kbd>Alt</kbd> <kbd>↑</kbd> / <kbd>↓</kbd>) and switch off
  those you don't use. Hidden pages are still a link or a keyboard shortcut away; Settings always
  stays. **Reset sidebar** puts it back.
- **Phone tabs:** **Settings → Layout → Phone tabs** picks the four pages along the bottom of a
  phone screen; everything else is under **More**, in your sidebar's order.
- **Other pages:** **Customise** on the **Listening history** tab of **Insights**, above the cards
  on **Now Playing** and on an artist's page does the same for their sections: move them (drag,
  the **⋯** menu, or <kbd>Alt</kbd> <kbd>↑</kbd> / <kbd>↓</kbd>), or **Hide** one (it waits under
  **Hidden sections**, with **Show**). The summary at the top of Insights stays first. An artist's
  sections are laid out once for every artist.
- **View options** (the sliders button):
  - On song lists (a playlist, an album, **Liked songs**, **Top tracks**, **Recently played**):
    **Comfortable** or **Compact** rows, and which columns show: **Album** (not on an album's own
    page), **Date added** (on playlists and Liked songs) and **Length**. Every song list follows the
    same choice.
  - On pages of cards (the Library's playlists, albums and artists, **Top artists** and **Top
    albums**, **New releases**): **Grid** or **List**, **Small** or **Large**. The Library, Top
    charts and New releases each keep their own.
- **Open on:** **Settings → Layout → Open on** picks the page Statsify starts on. To start on a
  playlist, an album or an artist, choose **Open Statsify here** in the **⋯** menu next to **Open in
  Spotify** on its page; for a pinned playlist or folder, in its **⋯** menu in the sidebar. The same
  menu then says **Stop opening Statsify here**, which goes back to the Overview.
  - Statsify opens there when it starts (in a browser, when you open its address). The logo and the
    **Overview** link always go to the Overview, reloading stays on the page you're on, and a link
    or bookmark to another page opens that page.
  - A playlist, album, artist or folder belongs to the account it was chosen in: signed in as
    someone else (or in the demo), and just after signing in, Statsify opens on the Overview.
  - If the item has gone (a playlist or folder deleted), Statsify opens on the Overview from then
    on and says so; **Choose another** goes to **Settings → Layout**. Offline, or with Spotify
    having trouble, it keeps opening there.

## Keyboard, charts and other details

### Keyboard shortcuts

Press <kbd>?</kbd> for this list in the app. It's also behind the keyboard button in the top bar and
**Keyboard shortcuts** in the right-click menu. On a Mac, <kbd>Ctrl</kbd> is <kbd>⌘</kbd>.

| Keys | What they do |
| --- | --- |
| <kbd>Space</kbd> | Play or pause |
| <kbd>Shift</kbd> <kbd>→</kbd> / <kbd>←</kbd> | Next or previous song |
| <kbd>S</kbd>, <kbd>R</kbd> | Shuffle, repeat |
| <kbd>L</kbd> | Show or hide lyrics |
| <kbd>Q</kbd> | Open the queue; again to hide it beside the page (<kbd>Esc</kbd> closes its window) |
| <kbd>F</kbd> | Full-screen player (then <kbd>C</kbd> cover, <kbd>L</kbd> lyrics, <kbd>B</kbd> both) |
| <kbd>F11</kbd> (Mac: <kbd>⌃</kbd> <kbd>⌘</kbd> <kbd>F</kbd>) | Full-screen window, in the desktop app |
| <kbd>/</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd> | Search |
| <kbd>G</kbd> then <kbd>O</kbd>, <kbd>T</kbd>, <kbd>R</kbd>, <kbd>I</kbd>, <kbd>L</kbd>, <kbd>N</kbd> or <kbd>S</kbd> | Go to Overview, Top charts, Recently played, Insights, Library, New releases or Settings |
| <kbd>[</kbd> | Collapse or expand the sidebar |
| <kbd>Ctrl</kbd> <kbd>+</kbd> / <kbd>−</kbd> / <kbd>0</kbd> | Bigger, smaller or normal interface, in the desktop app |
| <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd> | [Developer log](#the-developer-log) |

If you use speech input, or keys set things off by accident, turn off **Settings → Keyboard →
Single-key shortcuts**: <kbd>Space</kbd>, letters, <kbd>/</kbd>, <kbd>?</kbd> and <kbd>[</kbd> then
do nothing, while those with <kbd>Shift</kbd> or <kbd>Ctrl</kbd>, and <kbd>Esc</kbd>, keep working.
The list in the app then says **Off** next to the ones that don't.

### Charts, lists and messages

- **Charts:** most charts have a **Table** button with the same numbers. Hover or tap a chart, or
  reach it with <kbd>Tab</kbd> and use <kbd>←</kbd> / <kbd>→</kbd> (<kbd>Home</kbd> / <kbd>End</kbd> for the
  ends), to read each value; the heatmap and calendar also take <kbd>↑</kbd> / <kbd>↓</kbd>, and
  <kbd>Enter</kbd> on a calendar day opens its plays on **Streams**. On a phone the calendar opens
  on its latest weeks; swipe it for earlier ones.
- **Dates lead somewhere:** a record, your busiest day or a day in the calendar opens the plays of that
  day on **Streams**, where **Previous** and **Next** step to the period before or after.
- **Going back** returns to a list as you left it, with your search and sorting. A page's address says
  what it shows (the tab, the period), so in a browser you can bookmark it or send it to yourself.
- **Song lists:** select a song's number (or double-click its row) to play it; its **⋯** menu has
  the rest. On a phone-wide screen the lists leave out each song's length, so its title has room.
- **Tooltips:** rest the pointer on a button (or reach it with <kbd>Tab</kbd>) to see what it
  does, its state (**Repeat: all**, **Lyrics: on**) and its keyboard shortcut as keys:
  <kbd>Shift</kbd> <kbd>→</kbd> on Next, <kbd>G</kbd> then <kbd>I</kbd> on Insights in the sidebar.
  With single-key shortcuts turned off, tooltips only show the ones that still work. A tooltip
  stays while you move the pointer onto it, and <kbd>Esc</kbd> closes it. Touch screens don't show
  them.
- **Messages:** messages in the corner wait while the pointer is over them or one of their buttons
  has keyboard focus.

### On a Mac

The window has the usual traffic lights at the top left.

- **The green one** (or <kbd>⌃</kbd> <kbd>⌘</kbd> <kbd>F</kbd>, or the **View** menu) makes Statsify
  full screen in a space of its own, like any Mac app, and takes it out again. <kbd>F11</kbd> is the
  Mac's Show Desktop, and <kbd>Esc</kbd> doesn't leave full screen.
- **The red one** (or <kbd>⌘</kbd> <kbd>W</kbd>) follows *Settings → Stats & playback → Keep running
  in the menu bar*. On, the window hides and Statsify keeps running (click its Dock icon, or **Open
  Statsify** in its menu bar icon, to bring it back), leaving full screen first if it's in it. Off,
  Statsify quits.
- **Shortcuts** with <kbd>Ctrl</kbd> use <kbd>⌘</kbd> instead: <kbd>⌘</kbd> <kbd>K</kbd> to search,
  for example.
- **The title bar** moves the window when you drag it and zooms it when you double-click it. The
  window's frame is light or dark with Statsify's theme.

## Your account

### Changing your Client ID

Pasted the wrong Client ID, or made a new Spotify app? You can fix it before you're signed in:

- **Welcome page:** under the sign-in buttons it shows the Client ID in use, shortened to its first
  and last four characters (`1a2b…9f0e`), so you can compare it with the Spotify dashboard.
  **Change** opens the set-up screen with the saved ID filled in and selected: paste the right one
  and choose **Save and sign in**, or **Clear saved ID** and **Back**.
- **While signing in** (desktop app): if the browser shows Spotify's **INVALID_CLIENT** error
  instead of asking you to approve, Spotify will never come back to Statsify. Choose
  **Wrong Client ID?** to stop waiting and fix it, or **Cancel**.
- **After a failed sign-in:** the message offers **Check your Client ID** and **Try again**, with
  the Redirect URI your Spotify app must list. In a browser, coming back from Spotify's error page
  shows the same help.

Spotify says *INVALID_CLIENT: Invalid client* for a Client ID it doesn't know, and *Invalid
redirect URI* when your Spotify app's **Redirect URIs** don't include the address the set-up
screen shows, exactly. Signed in, the Client ID is also in **Settings → Account**; saving a
different one there asks first, then signs you out, because your sign-in belongs to the old ID.

### Signing in again for new features

Statsify only asks Spotify for the permissions its features use. A sign-in from an older version
of Statsify may not include a permission a newer feature needs (saving playlists, liking songs,
adding to playlists, playing in the browser): the first time you use it you'll be asked to
**Sign in again** once and approve it. That covers every feature at once; nothing else changes and
your stats stay as they are.

### Several tabs

In a browser, every Statsify tab shares one sign-in. Signing out in one signs out all of them,
and signing in (or opening the demo) in one does the same in the others. A history imported or
deleted in one changes in all of them.

## Installing, updating and uninstalling

The [README](../README.md#install) says which file to download and how to open an app that isn't
signed.

- **Checking the download:** `SHA256SUMS.txt` in each release lists every file's SHA-256 checksum.
  Compare it with `sha256sum <file>` on Linux, `shasum -a 256 <file>` on macOS or
  `Get-FileHash <file>` in Windows PowerShell.
- **Updating:** Statsify doesn't update itself yet. Install the new version over the old one; your
  history, settings and sign-in are kept. On Windows, if the old version's uninstaller asks, leave
  **Delete the application data** unticked: ticked, it erases your history and settings too.
- **Uninstalling:** remove Statsify like any other app. Your history and settings stay on your
  computer unless you delete them: the uninstaller of the Windows `-setup.exe` offers to ("Delete
  the application data"); elsewhere, delete the data folder yourself
  ([where it is](DATABASE.md#where-it-is)).
- **The portable Windows `.exe`** needs Microsoft Edge WebView2, which Windows 11 includes. The
  installers add it on Windows 10 if it's missing.
- **The web version:** each release also has `Statsify_<version>_web.zip` to host yourself; see
  [Production web build](DEVELOPMENT.md#production-web-build).
- **The latest changes, before a release:** builds of `main` are under
  [Actions → Desktop app](https://github.com/Kkkermit/Statsify/actions/workflows/desktop.yml) for 14
  days. Open a run and download `statsify-Windows`, `statsify-macOS` or `statsify-Linux` (you need to
  be signed in to GitHub).

## Troubleshooting

### Common problems

| What you see | What it means, and what to do |
| --- | --- |
| Spotify's page says *INVALID_CLIENT: Invalid client* | Spotify doesn't know the Client ID you entered. See [Changing your Client ID](#changing-your-client-id). |
| Spotify's page says *INVALID_CLIENT: Invalid redirect URI* | Your Spotify app's **Redirect URIs** must include the address on the set-up screen (and in **Settings → Account**) exactly: `http://127.0.0.1:43821/callback` for the desktop app. |
| "Spotify sign-in was cancelled." | Access wasn't approved on Spotify's page. Sign in again when you're ready. |
| "Spotify couldn't finish signing you in just now." | Spotify's sign-in service failed or couldn't be reached; your Client ID is fine. Try again in a moment. |
| "This sign-in link is invalid or has expired." | The sign-in took too long, or its link was already used. Start it again, or choose **Open Statsify** if it says you're already signed in (going Back right after signing in leads here). |
| "Your account isn't on this app's user list" | Spotify only lets accounts added under **User Management** in your Spotify app (in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)) use it, up to five. Add yours there, then try again. |
| "Spotify didn't allow this" | Your Spotify account isn't listed under **User Management** in your Spotify app (add it in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)), or the page is someone else's playlist, which Spotify doesn't share with apps in Development Mode. |
| "Session expired", or "Your Spotify session expired. Please sign in again." | Spotify ended the sign-in, for example because Statsify's access was removed on Spotify's [Manage apps](https://www.spotify.com/account/apps/) page. Sign in again. |
| "Your session ended in another Statsify tab." | You signed out in another tab: tabs share one sign-in. |
| Signed out, with your settings and Client ID gone, after restarting the PC or updating | Windows ended Statsify before its storage was saved. The desktop app now keeps a copy (`app-state.json`, [beside the database](DATABASE.md#where-it-is)) and puts it back when it starts, so this shouldn't happen again. Your history was never lost: it is in its own database, and comes back as soon as you sign in with the same Spotify account. When updating on Windows, leave **Delete the application data** unticked if the old version's uninstaller asks: it erases history and settings. |
| The desktop icon is blank after an update, until you click it | Windows was still showing the icon it had for the old version. The installer now tells Windows to redraw it. For one left blank by an earlier update, right-click the desktop and choose **Refresh**, or sign out of Windows and back in. |
| "You're offline" | Statsify can't reach Spotify. Check your connection; pages load again when you're back online. Your saved history, folders and pins still open (once you've been signed in online). |
| "Spotify asked us to slow down" | Spotify limits how many requests an app makes in a short time. Statsify waits on its own when Spotify asks for a short pause; when it asks for a minute or more, the message says how long. Then choose **Try again**. |
| "Spotify had a problem" | Spotify's servers aren't answering properly. Statsify has already tried loading it again; wait a minute and choose **Try again**. A player button that got this message did nothing: press it again once Spotify is back. |
| "You're offline" while you're connected | A Wi-Fi sign-in page (in a hotel or on a train, say) may be answering instead of Spotify. Sign in to the Wi-Fi in your browser, then try again. |
| Stats or playlists look out of date | Statsify keeps Spotify's answers for a few minutes, and checks kept playlists with Spotify each time you open one. **Settings → Data & about → Clear cache** fetches everything again (your history is kept). |
| "Nothing from a Spotify export was found." when importing | Choose the `.zip` from Spotify, or the `.json` files inside it, with the names Spotify gave them. |
| "Not in a form Statsify can read" next to a file | Spotify has changed how it writes that file. Everything else was imported. [Tell us](https://github.com/Kkkermit/Statsify/issues/new/choose) the file's name, but don't send the file. |
| "Damaged or incomplete zip" in the import summary | The download didn't finish. Download the file from Spotify's email again. |
| A song you had on repeat was counted once, or a song from a compilation twice, in a history imported before 1.4.0 | Import your extended streaming history again: that puts both right. |
| "Your listening history couldn't be opened, so new plays aren't being saved." | Statsify stops saving rather than risk overwriting your history. Choose **Try again**. If the message says the file is from a newer version of Statsify, update Statsify. |
| Play does nothing, or Spotify doesn't start | See [If it doesn't start](#if-it-doesnt-start). |
| No lyrics | See [Lyrics](#lyrics). |

Still stuck? Open an [issue](https://github.com/Kkkermit/Statsify/issues/new/choose) and
include what the developer log shows.

### The developer log

Right-click anywhere → **Developer log**, or press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd>.
Error messages and error toasts also have a **Details** button that opens it. It shows, as they
happen:

- **Errors:** crashes, failed requests, warnings and error messages you were shown.
- **Network:** every call to Spotify, the sign-in service and LRCLIB, with method, endpoint,
  status, time taken, and the data sent and received (select an entry). Retries and rate limits
  show as separate calls.
- **Desktop:** calls into the desktop app (history database, Spotify start, tray, window), each
  once, with the reason when the app refused one.
- **Events:** pages visited, playback changes, settings changes (one line per change, even while
  you drag a slider), history saves.
- **Console:** everything the app writes to its console.
- **System:** app version, platform, history and player state, settings: handy for bug reports
  (**Copy system info**).

Filter by endpoint, status or text; **Pause** to read without new entries arriving; **Export**
saves the whole log as a JSON file you can attach to a bug report. The log lives in memory only
(it starts empty each time) and is never sent anywhere. Access tokens, sign-in codes and other
secrets are masked before anything is recorded, and the system info shows your home folder as
`~`. Signing out (or switching to the demo) empties the log, so whoever uses the device next
can't read your account's data in it. It does contain song and playlist names, so look it over
before you share it.

**Developer tools** (also <kbd>F12</kbd> in the desktop app) opens the real WebView inspector:
elements, console, network and performance. In a browser, use the browser's own developer tools.

Right-clicking in a text field keeps the normal menu (cut, copy, paste), and Shift + right-click
always shows it. The menu works inside open dialogs too (the shortcuts list, the developer log).
