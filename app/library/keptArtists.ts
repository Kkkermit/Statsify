/**
 * The artists of the playlists kept on this device, for New releases. Read straight from the cache's
 * database: through `cache.ts`, reading a list counts as opening it, and builds every song. Follows
 * what `cache.ts` and `packSongs` write.
 */
import { openDB } from "idb";
import type { ArtistCount } from "../releases/artists";
import { LIBRARY_DB } from "./keptLists";

export async function keptPlaylistArtists(account: string): Promise<{ id: string; artists: ArtistCount[] }[]> {
	const out: { id: string; artists: ArtistCount[] }[] = [];
	try {
		// Opening it here would make it, without the cache's stores.
		if (!(await indexedDB.databases()).some((d) => d.name === LIBRARY_DB)) return out;
		const d = await openDB(LIBRARY_DB, undefined, { blocking: () => d.close() });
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
		// Storage unavailable: nothing is kept.
	}
	return out;
}

/** The artists of a packed list and how many of its songs each is on, or null when it isn't one. */
function artistsOf(rows: string): ArtistCount[] | null {
	try {
		const { a, t } = JSON.parse(rows) as { a?: unknown; t?: unknown };
		if (!Array.isArray(a) || !Array.isArray(t)) return null;
		const counts = new Map<number, number>();
		for (const row of t) {
			// Indexes into the artist table.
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
