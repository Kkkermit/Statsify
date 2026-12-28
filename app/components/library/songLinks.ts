/** What Spotify plays at once: a saved list matches a played one. */
const MAX = 100;

const isSong = (uri: string | null | undefined): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]+$/.test(uri);

/** Each song once. The history holds songs without a link, and a queue podcasts and local files, which playlists refuse. */
export const songLinks = (uris: (string | null)[]) => [...new Set(uris.filter(isSong))].slice(0, MAX);
