/**
 * The artists of the playlists kept on this device (`cache.ts`), for New releases: their songs
 * cost no request. Read straight from the cache's database, and only read: the cache's own code
 * loads at start-up, and only the releases code needs this. So it follows what `cache.ts` writes:
 * database `ss.library`, store `lists` keyed [account, "playlist:<id>"], each record
 * `{ v: 1, rows }` with `packItems`'s JSON: an artist table `a` of [id, name, uri], and songs `t`
 * whose twelfth field lists their artists by index into it.
 */
import { openDB } from "idb";
import type { ArtistCount } from "../releases/artists";

const LIBRARY = "ss.library";

/** Each kept playlist's artists, with how many of its songs each is on. Malformed lists are passed over. */
export async function keptPlaylistArtists(account: string): Promise<{ id: string; artists: ArtistCount[] }[]> {
	const out: { id: string; artists: ArtistCount[] }[] = [];
	try {
		// Never made here: the cache makes it, with its stores.
		if (!(await indexedDB.databases()).some((d) => d.name === LIBRARY)) return out;
		const d = await openDB(LIBRARY, undefined, { blocking: () => d.close() });
		try {
			const tx = d.transaction("lists");
			for (const key of await tx.store.getAllKeys()) {
				if (!Array.isArray(key) || key[0] !== account || typeof key[1] !== "string" || !key[1].startsWith("playlist:"))
					continue;
				const rows: unknown = (await tx.store.get(key))?.rows;
				const artists = typeof rows === "string" ? artistsOf(rows) : null;
				if (artists) out.push({ id: key[1].slice("playlist:".length), artists });
			}
		} finally {
			d.close();
		}
	} catch {
		// No storage, or none of it readable: nothing is kept.
	}
	return out;
}

/** A packed list's artists and their song counts, or null when it isn't one. */
function artistsOf(rows: string): ArtistCount[] | null {
	try {
		const { a, t } = JSON.parse(rows) as { a?: unknown; t?: unknown };
		if (!Array.isArray(a) || !Array.isArray(t)) return null;
		const counts = new Map<number, number>();
		for (const row of t) {
			const artists: unknown = Array.isArray(row) ? row[11] : null;
			if (!Array.isArray(artists)) continue;
			for (const i of artists)
				if (Number.isInteger(i) && i >= 0 && i < a.length) counts.set(i, (counts.get(i) ?? 0) + 1);
		}
		const out: ArtistCount[] = [];
		for (const [i, songs] of counts) {
			const [id, name] = Array.isArray(a[i]) ? (a[i] as unknown[]) : [];
			if (typeof id === "string" && id && typeof name === "string") out.push([id, name, songs]);
		}
		return out;
	} catch {
		return null;
	}
}
