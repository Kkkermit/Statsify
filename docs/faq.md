# FAQ

For what a message means, see [Troubleshooting](troubleshooting.md).

## Is Statsify free?

Yes, it costs nothing. It's open source under the [Apache-2.0](../LICENSE) licence, with no ads and no
subscription. If you'd like to support it, [star it on GitHub](https://github.com/Kkkermit/Statsify) or
[buy me a coffee](https://buymeacoffee.com/Kkermit).

## Is it made by Spotify?

No. Statsify is an independent project. It uses Spotify's official Web API, but isn't affiliated with,
endorsed by or sponsored by Spotify.

## Do I need Spotify Premium?

Stats, your library, lyrics and 30-second previews work with any account. Controlling playback needs
Premium. Spotify also asks for Premium on the account that creates the Client ID. If yours doesn't
have it, someone with Premium can create one and add you under **User Management**.

## Why do I need my own Client ID?

Statsify has no server, so there's no shared Statsify account at Spotify. Spotify also lets each
Client ID be used by at most five people, so one shared ID couldn't work for everyone. It's free and
takes about two minutes: see [Connect to Spotify](spotify-setup.md).

## Can friends or family use it?

Yes, up to five Spotify accounts per Client ID. Add each one under **User Management** in your Spotify
app and give them the Client ID. Everyone signs in with their own Spotify account on their own device.

## Where is my data kept?

On your computer. The desktop app keeps your history in one SQLite file in its data folder
([where it is](DATABASE.md#where-it-is)), and the web version keeps it in your browser. Statsify only
talks to Spotify, to LRCLIB for lyrics and to GitHub for new versions. [Privacy](privacy.md) has the details.

## Can Statsify play music by itself?

The desktop app can't: Spotify's music is protected, and on a computer only Spotify's own apps can
play it, so Statsify tells the Spotify app what to play, and starts it hidden when it needs to. With
Premium, the web version can also play in the browser tab.

## Why are some numbers or features missing?

Since February 2026, Spotify leaves popularity scores, follower counts, artists' top tracks and other
people's playlists out of what it shares with apps like Statsify. Statsify says where something isn't
available instead of showing zeros.

## Why are plays missing from Streams or All time?

Spotify only shares your last 50 plays, and not how long you listened to each. Statsify saves them
while it's open or in the tray, so if it's closed while you play more than that, it misses the oldest.
Your [next data export](importing.md) fills the gaps with the exact plays.

## Is there a phone app?

No, neither for iPhone nor for Android. Statsify runs on Windows, macOS and Linux. The web version works
in a phone's browser too, if you [host it yourself](install.md#the-web-version).

## How do I update Statsify?

Choose **Update to** at the top of the window when it shows, then **Update and restart**. To look for a
new version yourself, open **Settings → Data & about → Updates**. Your history, settings and sign-in are
kept. Versions up to 1.5.0 don't have this: download the new one and install it over the old one.
[Updating](install.md#updating) has the details.

## How do I uninstall it and delete my data?

In Statsify, **Settings → Account → Sign out and erase data** deletes your history from this computer;
your settings, folders and pins stay. Then remove the app like any other. The Windows installer's
uninstaller can also delete the app's data. Neither touches your Spotify account.
[Deleting your data](privacy.md#deleting-your-data) says what each one removes, and how to take away
Statsify's access to Spotify.
