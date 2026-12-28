/** Histories, export records and songs for the tests. */
import type { Track } from "../spotify/types";
import { emptyDataset, UNKNOWN, UNKNOWN_ALBUM, type Dataset } from "./dataset";
import { DatasetBuilder } from "./datasetBuilder";
import { ingestRecords } from "./parse";

export const trackUri = (track: string) => `spotify:track:${track.replace(/\W/g, "").padEnd(22, "0").slice(0, 22)}`;

/** A play as the extended streaming history has it, ended at `ts`. */
export const exportedPlay = (ts: string, track: string, artist: string, ms: number, extra: Record<string, unknown> = {}) => ({
	ts,
	ms_played: ms,
	master_metadata_track_name: track,
	master_metadata_album_artist_name: artist,
	master_metadata_album_album_name: `${artist} LP`,
	spotify_track_uri: trackUri(track),
	platform: "Windows 10 (10.0.19045; x64)",
	conn_country: "GB",
	reason_end: "trackdone",
	shuffle: false,
	skipped: null,
	offline: false,
	...extra,
});

/** A song as "recently played" gives it. */
export const webTrack = (name: string, artist: string, durationMs: number) =>
	({ id: "1", kind: "track", name, uri: trackUri(name), durationMs, artists: [{ id: "b", name: artist, uri: "" }], album: { name: `${artist} LP` } }) as unknown as Track;

export function datasetFromExport(records: unknown[]): Dataset {
	const b = new DatasetBuilder(emptyDataset("me"));
	ingestRecords("Streaming_History_Audio_2024.json", records, b);
	return b.finish();
}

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

/** Exactly these plays: `DatasetBuilder` would leave out the ones it takes for duplicates. */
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
