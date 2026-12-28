/** As many songs as Spotify plays at once, so a saved list matches a played one. */
const MAX = 100;

const isSong = (uri: string | null | undefined): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]+$/.test(uri);

/** Each song once, and only what a playlist takes: history can hold songs without a link, a queue podcasts and local files. */
export const songLinks = (uris: (string | null)[]) => [...new Set(uris.filter(isSong))].slice(0, MAX);
