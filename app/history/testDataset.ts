/** For tests: histories made of exactly the plays given. */
import { emptyDataset, UNKNOWN, UNKNOWN_ALBUM, type Dataset } from "./dataset";

export interface TestPlay {
	ts: number;
	ms: number;
	track: string;
	artist: string;
	album?: string;
	flags?: number;
	platform?: string;
	country?: string;
	image?: string;
}

/** A dataset holding these plays, interned the way `DatasetBuilder` does but without its de-duplication. */
export function datasetOf(plays: TestPlay[]): Dataset {
	const ds = emptyDataset("me");
	const sorted = [...plays].sort((a, b) => a.ts - b.ts);
	const intern = (list: string[], ids: Map<string, number>, value: string) => {
		let i = ids.get(value);
		if (i === undefined) {
			i = list.length;
			list.push(value);
			ids.set(value, i);
		}
		return i;
	};
	const artists = new Map<string, number>();
	const albums = new Map<string, number>();
	const tracks = new Map<string, number>();
	const platforms = new Map<string, number>();
	const countries = new Map<string, number>();
	const n = sorted.length;
	ds.ts = new Float64Array(n);
	ds.ms = new Uint32Array(n);
	ds.track = new Uint32Array(n);
	ds.flags = new Uint8Array(n);
	ds.platform = new Uint8Array(n);
	ds.country = new Uint8Array(n);
	sorted.forEach((p, i) => {
		const key = `${p.track}\u0001${p.artist}`;
		let t = tracks.get(key);
		if (t === undefined) {
			t = ds.tracks.length;
			ds.tracks.push({
				n: p.track,
				a: intern(ds.artists, artists, p.artist),
				al: intern(ds.albums, albums, p.album ?? UNKNOWN_ALBUM),
				u: `spotify:track:${t}`,
				...(p.image ? { i: p.image } : {}),
			});
			tracks.set(key, t);
		}
		ds.ts[i] = p.ts;
		ds.ms[i] = p.ms;
		ds.track[i] = t;
		ds.flags[i] = p.flags ?? 0;
		ds.platform[i] = p.platform ? intern(ds.platforms, platforms, p.platform) : UNKNOWN;
		ds.country[i] = p.country ? intern(ds.countries, countries, p.country) : UNKNOWN;
	});
	return ds;
}
