# Connect to Spotify

Statsify signs in to Spotify with your own **Client ID**, a free key you make once in Spotify's
developer dashboard. It takes about two minutes. Choose **Connect Spotify** and the app walks you
through it.

## Make your Client ID

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), sign in with your
   Spotify account and choose **Create app**. Any name and description will do.
2. Under **Redirect URIs**, add the address Statsify's set-up screen shows, exactly. For the desktop
   app it's this one (not `localhost`, which Spotify refuses):

   ```text
   http://127.0.0.1:43821/callback
   ```

   If you host the web version yourself, it's `https://<your-domain>/callback`.

3. Tick **Web API** and **Web Playback SDK**, and save.
4. Under **User Management**, add the email address of each Spotify account that will use Statsify
   (up to five).
5. Copy the **Client ID** from your Spotify app's **Basic Information** page (or that page's whole
   address), paste it into Statsify and choose **Save and sign in**.
6. Your browser opens for you to approve access. Then come back to Statsify.

**Has someone given you their Client ID?** Ask them to add your Spotify account's email under **User
Management**, then start at step 5 with the ID they gave you.

The Client ID isn't a password, and there's no client secret to copy. You type your password on
Spotify's own page only.

If Spotify's page says _INVALID_CLIENT_, the Client ID or the redirect address isn't quite right: see
[Changing your Client ID](#changing-your-client-id).

## Why do I need my own Client ID?

Statsify has no server, so there's no Statsify account at Spotify for everyone to share. Spotify also
has rules for apps like this one (it calls them Development Mode apps):

- At most **five** Spotify accounts can use one Client ID, each added under **User Management**. So
  each person, or a household, makes their own.
- The account that makes it needs **Spotify Premium**.
- **Controlling playback** needs Premium on every account that does it.

## Changing your Client ID

Pasted the wrong Client ID, or made a new Spotify app? You can fix it before you're signed in:

- **On the welcome page:** under the sign-in buttons it shows the Client ID in use, shortened to its
  first and last four characters (`1a2b…9f0e`), so you can compare it with the Spotify dashboard.
  **Change** opens the set-up screen with the saved ID filled in and selected: paste the right one
  and choose **Save and sign in**, or **Clear saved ID** and **Back**.
- **While signing in** (desktop app): if the browser shows Spotify's **INVALID_CLIENT** error
  instead of asking you to approve, Spotify will never come back to Statsify. Choose
  **Wrong Client ID?** to stop waiting and fix it, or **Cancel**.
- **After a failed sign-in:** the message offers **Check your Client ID** and **Try again**, with
  the Redirect URI your Spotify app must list. In a browser, coming back from Spotify's error page
  shows the same help.

Spotify says _INVALID_CLIENT: Invalid client_ for a Client ID it doesn't know, and _Invalid redirect
URI_ when your Spotify app's **Redirect URIs** don't include the address the set-up screen shows,
exactly.

Signed in, the Client ID is also in **Settings → Account**. Saving a different one there asks first,
then signs you out, because your sign-in belongs to the old ID.

## Signing in again for new features

Statsify only asks Spotify for the permissions its features use ([Privacy](privacy.md#permissions)
lists them). A sign-in from an older version of Statsify may not include a permission a newer feature
needs (saving playlists, liking songs, adding to playlists, playing in the browser). The first time
you use it you'll be asked to **Sign in again** once and approve it. That covers every feature at
once; nothing else changes and your stats stay as they are. The desktop app carries on as it is until
you've approved it in your browser, and **Cancel** leaves you where you were.

## The page you asked for

Opening a link to a page of Statsify while signed out shows the start screen first, and signing in then
opens that page. The same goes for the page you were on when Spotify ended your session. After signing
out yourself, you start afresh.

## Several tabs

In a browser, every Statsify tab shares one sign-in. Signing out in one signs out all of them, and
signing in (or opening the demo) in one does the same in the others. A history imported or deleted in
one changes in all of them.
