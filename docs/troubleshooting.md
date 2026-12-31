# Troubleshooting

Find the message you saw, or what isn't working. [The developer log](#the-developer-log) shows what
went wrong when none of these fit.

## Installing and updating

### Windows says "Windows protected your PC"

That's SmartScreen, which warns about apps that aren't signed yet, from an "Unknown publisher". It hasn't
found a virus. Choose **More info**, then **Run anyway**.

### macOS says Statsify "is damaged and can't be opened"

The app is fine but unsigned. Run this in Terminal, then open Statsify again.

```bash
xattr -dr com.apple.quarantine /Applications/Statsify.app
```

### macOS won't open Statsify at all

Try to open it once, then go to **System Settings → Privacy & Security**, scroll down and choose
**Open Anyway**. On macOS 14 and earlier, Control-click the app and choose **Open**.

### There's no tray icon on Linux

The tray needs AppIndicator support. On GNOME, install the _AppIndicator and KStatusNotifierItem
Support_ extension and restart Statsify.

### The portable Windows app doesn't start

It needs Microsoft Edge WebView2. Windows 11 has it. On Windows 10, use the installer, which adds
WebView2 when it's missing.

### An update didn't install

The **Updates** page (**Settings → Data & about → Updates**) says why. Your version goes on working and
nothing is lost.

- **"Couldn't reach GitHub"** or a download that stopped: check your connection and try again.
- **"The download isn't signed by Statsify's maker":** what arrived wasn't the genuine package, so it
  was thrown away. Try again on another network. If it goes on, please
  [report it](../SECURITY.md#reporting-a-vulnerability).
- **"Statsify couldn't replace its own files":** close other copies of Statsify, and check the disk isn't
  full and that you may change the folder Statsify is in.

**Download it yourself** always works: [install it by hand](install.md#by-hand).

### There's no "Update to" button

You have the latest version, you chose **Skip this version**, or **Check for updates** is off. The
**Updates** page says which version you have. It stays out of the demo.

### The desktop icon is blank after an update, until you click it

Windows was still showing the icon it had for the old version. The installer now tells Windows to
redraw it. For one left blank by an earlier update, right-click the desktop and choose **Refresh**, or
sign out of Windows and back in.

### You're signed out, with your settings and Client ID gone, after a restart or an update

Windows ended Statsify before its storage was saved. The desktop app now keeps a copy
(`app-state.json`, [beside the database](DATABASE.md#where-it-is)) and puts it back when it starts, so
this shouldn't happen again. Your history was never lost: it is in its own database, and comes back as
soon as you sign in with the same Spotify account.

When updating on Windows, leave **Delete the application data** unticked if the old version's
uninstaller asks: it erases history and settings.

## Signing in

### Spotify says "INVALID_CLIENT: Invalid client"

Spotify doesn't know the Client ID you entered. On Statsify's welcome page, choose **Change** next to
the Client ID, paste the one from your Spotify app's **Basic Information** page and sign in again.
[Changing your Client ID](spotify-setup.md#changing-your-client-id) has more.

### Spotify says "INVALID_CLIENT: Invalid redirect URI"

Your Spotify app's **Redirect URIs** must include the address on the set-up screen (and in **Settings
→ Account**) exactly. For the desktop app it's this one:

```text
http://127.0.0.1:43821/callback
```

Common slips are a missing `/callback`, `https` instead of `http`, and `localhost` instead of
`127.0.0.1`.

### The browser never goes back to Statsify after signing in

When Spotify's page shows an error, it can't send you back to the app. In Statsify, choose **Wrong
Client ID?** to stop waiting, then fix the Client ID or the redirect URI as above.

### "Could not open the sign-in listener on 127.0.0.1:43821."

The desktop app waits for Spotify's answer at that address, and another app has it: often a second copy of
Statsify, open for another user of the computer. Close it, or restart the computer, then sign in again.

### "Sign-in timed out. Please try again."

The desktop app waits five minutes for you to approve access in your browser. Sign in again. If Spotify's
page showed an error, fix the Client ID or the Redirect URI first, as above.

### "Spotify sign-in was cancelled."

Access wasn't approved on Spotify's page. Sign in again when you're ready.

### "Spotify couldn't finish signing you in just now."

Spotify's sign-in service failed or couldn't be reached; your Client ID is fine. Try again in a
moment.

### "Spotify didn't accept this sign-in."

The link back from Spotify's page was already used, or took too long. Sign in again. If it goes on, check
the Client ID and the Redirect URI, as above.

### "This sign-in link is invalid or has expired."

The sign-in took too long, or its link was already used. Start it again, or choose **Open Statsify**
if it says you're already signed in (going Back right after signing in leads here).

### "Your Spotify account isn't on this app's list yet"

Spotify only lets in the accounts, up to five, that the owner of the Client ID has added under **User
Management** in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). If someone gave
you the Client ID, ask them to add your account's email there. If it's yours, add it yourself. Then try
again.

### "Spotify didn't allow this"

Your Spotify account isn't listed under **User Management** in your Spotify app (add it in the
[Spotify Developer Dashboard](https://developer.spotify.com/dashboard)), or the page is someone else's
playlist, which Spotify doesn't share with apps in Development Mode.

### "Session expired", or "Your Spotify session expired. Please sign in again."

Spotify ended the sign-in, for example because Statsify's access was removed on Spotify's
[Manage apps](https://www.spotify.com/account/apps/) page. Sign in again.

### "Your session ended in another Statsify tab."

You signed out in another tab: [tabs share one sign-in](spotify-setup.md#several-tabs).

## Playing music

### "Spotify isn't installed on this PC"

Install the Spotify desktop app from [spotify.com/download](https://www.spotify.com/download/) or the
Microsoft Store, sign in once, then press Play again. Or choose another device.

If you have the Microsoft Store version, turn its alias on in Windows (_Settings → Apps → Advanced app
settings → App execution aliases_), or install Spotify from spotify.com.

### "Spotify started but hasn't come online"

Spotify is probably waiting for you to sign in or update. Choose **Open Spotify**, sign in, and close
its window; next time it will start hidden. Also check you're online.

### "No active Spotify device", or Play does nothing

Statsify is a remote, and the music plays in a Spotify app. Starting Spotify in the background is off,
or this isn't the desktop app. Open Spotify, or use the devices button in the player bar to pick a
phone or speaker. **Settings → Stats & playback → Start Spotify in the background** turns it back on:
see [how that works](playing.md#spotify-starts-hidden-on-its-own).

### "Playback control needs Spotify Premium"

Spotify only lets Premium accounts be controlled by other apps. Without Premium you still get every
stat, 30-second previews and **Open in Spotify**.

### "Can't reach Spotify. Check your connection."

Statsify can't reach Spotify's servers. Check you're online; it keeps trying.

### Music plays on the wrong device

Use the devices button to move it. Statsify picks this PC first when it has to choose.

### A device is greyed out: "can't be controlled from here"

Spotify doesn't let other apps control some devices (some TVs, cars and speakers). Start the music on
it from Spotify itself, or pick another device.

## Your history

### "Nothing from a Spotify export was found." when importing

Choose the `.zip` from Spotify, or the `.json` files inside it, with the names Spotify gave them.

### "Not in a form Statsify can read" next to a file

Spotify has changed how it writes that file. Everything else was imported.
[Tell us](https://github.com/Kkkermit/Statsify/issues/new/choose) the file's name, but don't send the
file.

### "Damaged or incomplete zip" in the import summary

The download didn't finish. Download the file from Spotify's email again.

### Some plays are missing from Streams or All time

Spotify only shares your last 50 plays, so if Statsify is closed while you play more, the oldest are
missed. [Plays Statsify saves itself](importing.md#plays-statsify-saves-itself) says when it looks, and
your next data export fills the gaps.

### Wrong counts in a history imported before 1.4.0

A song you had on repeat was counted once, or a song from a compilation twice. Import your extended
streaming history again: that puts both right.

### "Your listening history couldn't be opened, so new plays aren't being saved."

Statsify stops saving rather than risk overwriting your history. Choose **Try again**. If the message
says the file is from a newer version of Statsify, [update Statsify](install.md#updating).

In a browser, a history that's damaged, or that a newer version of Statsify saved, is kept as it is too.
Reload the page, which also fetches the newest version. If that doesn't help, **Import history → Delete
history** starts again: import your export once more and nothing in it is lost.

## Lyrics

### "No lyrics for this song yet"

LRCLIB doesn't have them: popular songs are well covered, less-known ones can be missing. **Add them on
LRCLIB** opens the site; Statsify looks again after three days.

### Lyrics that don't follow the music

LRCLIB only has plain lyrics (without timing) for this song, so they show as text.

### Lyrics run early or late

Nudge them with **−** and **+** next to the lyrics, a tenth of a second at a time. Statsify remembers
the change for that song. For every song, change
[the default timing](lyrics.md#timing).

### "Instrumental"

LRCLIB lists the song as having no words.

### "No lyrics for podcasts"

Lyrics are only looked up for songs.

### "Couldn't load the lyrics"

LRCLIB couldn't be reached, was busy or took too long. Choose **Try again**.

### "Lyrics are turned off"

Choose **Turn on lyrics**, or turn on **Settings → Lyrics → Show lyrics**.

## Spotify and your connection

### "You're offline"

Statsify can't reach Spotify. Check your connection; pages load by themselves when you're back online.
Your saved history, folders and pins still open (once you've been signed in online).

If you are connected, a Wi-Fi sign-in page (in a hotel or on a train, say) may be answering instead of
Spotify. Sign in to the Wi-Fi in your browser, and the page loads within a minute.

### "Spotify asked us to slow down"

Spotify limits how many requests an app makes in a short time. Statsify waits on its own when Spotify
asks for a short pause, and pages load by themselves afterwards. When it asks for a minute or more, the
message says how long; reloading doesn't make it shorter. Top lists, albums, artists and playlists you
opened lately still show, with a note that they may be out of date.

### "Spotify's limit for your app is used up"

Spotify also allows each developer account a number of requests, shared by all its Client IDs. The
message says how long Spotify asked to wait; it can be most of a day. Your saved history still opens
meanwhile.

### "Spotify had a problem"

Spotify's servers aren't answering properly. The page loads by itself once they do, or choose **Try
again**. A player button that got this message did nothing: press it again once Spotify is back.

### Stats or playlists look out of date

Statsify checks playlists with Spotify each time you open one. Your top songs and artists, and an
artist's albums, can be up to three hours old, an artist's details a day and an album a week.
**Settings → Data & about → Clear cache** fetches everything again (your history is kept).

## Still stuck?

Open an [issue](https://github.com/Kkkermit/Statsify/issues/new/choose) and include what the developer
log shows.

## The developer log

Right-click anywhere → **Developer log**, or press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd>.
Error messages and error toasts also have a **Technical details** button that opens it. It
shows what the app did, newest first:

- **Errors:** crashes, failed requests and commands, warnings and error messages you were shown. Each
  problem is there once, with how often it came up.
- **Network:** every call to Spotify, the sign-in service and LRCLIB, with method, endpoint, status and
  time taken. A failed one says why, how long Spotify asked to wait, and when it was tried again.
- **Desktop:** calls into the desktop app (history database, Spotify start, tray, window), each once,
  with the reason when the app refused one.
- **Events:** signing in and out, pages visited, playback and settings changes, history saves and
  imports, being offline, and anything slow.
- **Console:** everything the app writes to its console.
- **System:** app version, platform, history and player state, and the settings you changed.

Select an entry for its details: what was sent, what came back, and every try of a request. The list
holds still while you read; **new** at its top goes back to the newest.

Type in the filter to find entries with all the words you give (`429 playlists`), or without one
(`-lrclib`). **Copy** copies the entries on show as text; **Export** saves the whole log and the system
info as a JSON file you can attach to a bug report.

The log lives in memory only (it starts empty each time) and is never sent anywhere. Access tokens,
sign-in codes, e-mail addresses, the names of accounts and devices, and your home folder are masked
before anything is recorded, and your listening history only shows as counts. Signing out (or switching
to the demo) removes everything about your account from it, so whoever uses the device next can't read
that. It does contain the names of songs and playlists, so look it over before you share it.

### Developer tools

**Developer tools** in the right-click menu (also <kbd>F12</kbd> in the desktop app) opens the real
WebView inspector: elements, console, network and performance. In a browser, use the browser's own
developer tools.

Right-clicking in a text field keeps the normal menu (cut, copy, paste), and Shift + right-click
always shows it. The menu works inside open dialogs too (the shortcuts list, the developer log).
