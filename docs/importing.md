# Import your history

Spotify's API only shares your last 50 plays, and not how long you listened to each. Statsify builds
your full history from your Spotify data export and the plays it saves itself, and keeps it on this
device, separately for each account. **Streams**, **All time** and most of **Insights** are built from
it. Importing is optional, and free.

## Get your data from Spotify

1. Open **Import history** and choose **Privacy settings**, or go to
   [spotify.com/account/privacy](https://www.spotify.com/account/privacy/).
2. Tick both kinds of data and request them:
   - **Account data**, within about 5 days: the last year of plays, your library, playlists,
     searches, Wrapped and [more you can keep](#the-rest-of-your-export).
   - **Extended streaming history**, within about 30 days: every play since you joined, with skips,
     devices and countries.
3. Confirm the request in the email Spotify sends you. It only starts once you have.
4. Spotify emails you a link when each is ready. Download the `.zip` soon: the link expires.

## Import it

Drop each `.zip` anywhere on the **Import history** page just as it is, or use **Choose files**. The
`.json` files from inside it work too, and so does the folder a Mac unpacks it into, dropped on the
page. They're read on this device; nothing is uploaded. Your plays are added straight away.

- **Import each when it arrives:** you can import Account data now and the extended streaming history
  later. Plays in both are counted once and keep the extended history's details (album, device,
  skips), and importing the same file again adds nothing.
- **Carry on meanwhile:** you can open other pages while a long history is read, or drop more files on
  the page: they're read next.
- **Import complete** lists, for each file, the new plays, podcast plays, plays you already had, and
  entries skipped because they had no song or episode (ads, for example). It also counts the files
  nothing could be read from, and says why beside each: download a damaged one again and add it.

Importing waits until Spotify has said which account you're signed in to, because the history is kept
per account. The page says so while it checks, and offers **Try again** if Spotify can't be reached.

## The rest of your export

**Account data** holds more than plays. After an import, **Also in your export** lists what it found,
and you tick what to keep. Nothing of it is kept unless you choose **Keep**, and Statsify works the same
without it. The one thing every import takes from your library and playlists is the link and album of
songs you've played, so your history has covers.

| Part                           | What it adds                                                              |
| ------------------------------ | ------------------------------------------------------------------------- |
| **Saved library**              | Songs you saved but never played, and the songs and artists you've hidden |
| **Playlists**                  | How your playlists overlap, and which you've left alone                   |
| **Searches**                   | What you look for most and when, and past searches on the **Search** page |
| **Wrapped & Sound Capsule**    | Spotify's own look at your years, months and weeks                        |
| **Taste profile**              | How Spotify describes your taste, and whose listener it counts you as     |
| **Join date & followers**      | How long you've been on Spotify, and how many follow you                  |
| **Prompts & voice requests**   | What you've asked Spotify for in words                                    |
| **Podcast ratings & comments** | What you rated and wrote                                                  |
| **Ad interests**               | What Spotify thinks you're into, used to choose your ads                  |

### Where it shows

**Insights → Spotify data**, once you've kept something. **Customise** moves or hides its sections.
What you search for most is also offered on the empty **Search** page, an artist's page says how often
you searched for them and whose listener Spotify counts you as, and the Overview has a
**Saved, never played** widget to add.

- **Never played** compares what you saved with your listening history, so it needs the **Extended
  streaming history**. With Account data alone, which covers about a year, it says "Not played since"
  and the month your history starts. If your last import is more than a month old, it also says when
  it ends: import a newer export to bring it up to date. If months are missing between an older extended
  history and newer Account data, it says "Not in your history" instead. You can play those songs from
  there, or save them as a private playlist.
- **Sound Capsule** shows your last weeks and months: minutes, top songs and artists, and the
  highlights Spotify picked out, such as a song on repeat. Choose a week or a month to see what was at
  its top.
- **Wrapped** shows Spotify's minutes for the year next to those in your history. Yours are often
  higher: Wrapped stops counting weeks before the year ends. Newer exports give Wrapped's genres only
  as codes, so Statsify shows the genres of your top 20 artists of that year instead.
- **Ad interests** are put in words and sorted into groups. The rest are codes that only Spotify can
  read, and Statsify says how many there are.

If you imported your export with a Statsify older than 2.0, import the same file again: it now reads
Sound Capsule by the week, its highlights and more of Wrapped, and gives your songs their covers. Your
plays aren't counted twice.

### What Statsify never opens

Files about your payments, address, family plan, contact details, messages, customer service chats,
precise location and Spotify for Artists. The import says which it left alone. Of your profile it
reads only the date you joined, and of the people you follow, block and are followed by, only how
many.

What you keep stays on this device, for the account you're signed in to. It isn't sent anywhere.

### Changing your mind

- **Remove a part:** **Import history → Kept from your export** removes any part, or all of them. Your
  listening history stays. To add a part you left out, import the same file again.
- **Import a newer export:** a new library, set of playlists or ad interests replaces the one you
  kept; the rest adds to it. Statsify says so before you choose, in case the file is the older one.
  If you add an export's files one by one, choose what to keep after the last one, so that
  `Playlist2.json` doesn't replace the playlists of `Playlist1.json`.

Spotify doesn't document these files and changes them now and then. If Statsify can't make sense of
one, it says so and leaves it out: please
[open an issue](https://github.com/Kkkermit/Statsify/issues/new/choose) with the file's name, never
the file itself.

## Plays Statsify saves itself

While Statsify is open or in the tray, it saves Spotify's recently played list: on start-up, when you
come back to the window, every 10 minutes and shortly after each song. **Streams** and **Import
history** show where your history is saved and when new plays were last saved; **Save new plays now**
does it at once.

Because Spotify only shares the last 50 plays without their length, a saved play counts as the whole
song, and if Statsify is closed while you play more than 50 songs, the oldest are missed. Your next
data export fills the gaps: an exported play replaces the saved one.

## Backing up, exporting and deleting

- **Back up:** in the desktop app, your history (and what you kept of your export) is one SQLite file
  you can copy. [The history database](DATABASE.md#backups-and-moving-pcs) says where it is and how.
  In a browser it lives in the browser's storage for the site, so keep your Spotify export to import
  again.
- **Export:** **Import history → Export as CSV** saves a spreadsheet with a row for every time you
  played a song: when, for how long, the album, device and country, and whether you skipped it.
  **Streams → Export CSV** saves the period on screen. Podcasts and audiobooks aren't included.
- **Delete:** **Import history → Delete history** removes the imported and saved plays from this
  device, and stops an import still running. The last 50 plays, which Spotify still lists, are saved
  again. To delete everything at once, see [Deleting your data](privacy.md#deleting-your-data).
