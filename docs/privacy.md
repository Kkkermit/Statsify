# Privacy

Statsify has no server, no tracking and no analytics. Your listening history stays on your device.

## What Statsify talks to

- **Spotify:** its Web API, sign-in service, covers and previews.
- **[LRCLIB](https://lrclib.net),** for lyrics. It gets the song's title, artist, album and length, and
  nothing about you. Turn lyrics off with **Settings → Lyrics → Show lyrics**; nothing is looked up
  then.
- **GitHub,** in the desktop app, to see whether there's a new version and to download it when you choose
  to. It gets nothing about you or your listening; like any site, it sees your internet address. Turn
  the checking off with **Settings → Data & about → Check for updates**.

Nothing else. There are no usage statistics and no crash reports.

## What stays on your device

- **Your history,** and anything you kept from your Spotify export. The desktop app keeps them in one
  SQLite file that you can open, query and back up ([where it is](DATABASE.md#where-it-is)).
- **Your settings, Client ID and sign-in,** with your folders and pins, lyrics timing and where songs
  stopped. They're on your computer too. Your password never is: you type it on Spotify's own page.
- **Copies that make things quicker:** the playlists, albums and artists you've opened, your top songs
  and artists, saved albums and followed artists, New releases, covers and lyrics. Signing out removes
  all of these but the covers and lyrics.

The web version keeps everything in your browser. Browsers can clear a site's data when the disk fills up,
so after an import Statsify asks yours to keep the history. Some browsers ask you first.

Your data export holds more than plays. [What Statsify never opens](importing.md#what-statsify-never-opens)
lists the files it leaves alone, and of the rest it keeps only what you choose. The songs in your
history also get their links and albums from the library and playlists in the file, to show covers.

## Permissions

Statsify asks Spotify only for what its features use:

- **Seeing** your profile, top items, recently played, library, playlists and followed artists.
- **Seeing and controlling** playback.
- **Making private playlists,** adding songs to your own and collaborative playlists, and liking songs.
  It never removes or reorders songs in a playlist, and never deletes one.
- **In the web version only,** streaming and your email address, which Spotify's in-browser player
  requires. Statsify never reads the address.

## Deleting your data

- **Everything from your account on this device:** **Settings → Account → Sign out and erase data**,
  then **Erase and sign out**. It deletes your history and what you kept of your export, with the
  copies listed above and where songs stopped, then signs you out. It only erases once the history has
  loaded; if Spotify can't be reached it says so and keeps you signed in, so nothing is left behind that
  you think is gone. Your settings, layout, Client ID, folders, pins, lyrics timing, how you sort each
  playlist and when you last looked at New releases stay, and so does the history of any other account
  you've signed in with here.
- **Only the history:** **Import history → Delete history** removes the imported and saved plays.
  Statsify then goes on saving new ones, starting with the last 50 that Spotify lists.
- **Only what you kept of your export:** **Import history → Kept from your export** removes any part, or
  all of them.
- **The files themselves:** when you [uninstall Statsify](install.md#uninstalling), the Windows
  installer can delete them; elsewhere, delete the data folder.

None of this changes anything in your Spotify account.

## Taking away Statsify's access

Remove it on Spotify's [Manage apps](https://www.spotify.com/account/apps/) page. Statsify is then
signed out, and has to ask you again before it can see anything.

## Security

[How Statsify protects your data](../SECURITY.md#how-statsify-protects-your-data) covers signing in,
your tokens, the desktop app's limits and how to report a vulnerability.
