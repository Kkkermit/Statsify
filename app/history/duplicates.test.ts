/**
 * One listening, reaching the history every way it can (the extended history, Account data and
 * "recently played", in any order, whole or in part, again and again), against what was played.
 */
import { describe, expect, it } from "vitest";
import type { RecentPlay, Track } from "../spotify/types";
import { DatasetBuilder, emptyDataset, FLAG, type Dataset } from "./dataset";
import { ingestRecords } from "./parse";
import { mergeRecentPlays } from "./sync";

interface Song {
	name: string;
	/** The artist an export names, and the one the Web API does: they differ on a compilation. */
	artist: string;
	webArtist: string;
	length: number;
}

interface Play {
	song: Song;
	/** When it ended. */
	end: number;
	ms: number;
}

type Source = "extended" | "account" | "synced";
const SOURCES: Source[] = ["extended", "account", "synced"];

/** Repeatable random numbers from 0 to 1 (mulberry32). */
function random(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Forty plays, one after the other: mostly songs on repeat, some skipped at once, some part-way. */
function listen(rand: () => number, compilations: boolean): Play[] {
	const lengths = [15_000, 31_000, 45_000, 61_400, 90_700, 183_200, 247_000, 612_000];
	const songs = Array.from({ length: 4 }, (_, i): Song => {
		const artist = compilations && i === 0 ? "Various Artists" : `Artist ${i % 2}`;
		return {
			name: `Song ${i}`,
			artist,
			webArtist: `Artist ${i % 2}`,
			length: lengths[Math.floor(rand() * lengths.length)],
		};
	});
	let time = Date.UTC(2024, 0, 1, 10) + Math.floor(rand() * 60_000);
	let song = songs[0];
	return Array.from({ length: 40 }, () => {
		if (rand() < 0.25) song = songs[Math.floor(rand() * songs.length)];
		const kind = rand();
		const ms =
			kind < 0.65 ? song.length : Math.floor(rand() * (kind < 0.85 ? Math.min(20_000, song.length) : song.length));
		time += ms;
		const play = { song, end: time, ms };
		time += Math.floor(rand() * (rand() < 0.8 ? 1500 : 6 * 3_600_000));
		return play;
	});
}

const uri = (song: Song) => `spotify:track:${song.name.replace(" ", "").padEnd(22, "0")}`;
/** Spotify lists only plays of 30 seconds or more as recently played. */
const listed = (play: Play) => play.ms >= 30_000;
const iso = (time: number) => new Date(time).toISOString();

/** The history once `plays` have reached it from `source`. */
function add(ds: Dataset, source: Source, plays: Play[]): Dataset {
	if (source === "synced") {
		const recent = plays.filter(listed).map(({ song, end }): RecentPlay => ({
			playedAt: iso(end),
			track: {
				kind: "track",
				name: song.name,
				uri: uri(song),
				durationMs: song.length,
				artists: [{ name: song.webArtist }],
				album: { name: "LP", images: [] },
			} as unknown as Track,
		}));
		return mergeRecentPlays(ds, recent).dataset;
	}
	const records = plays.map(({ song, end, ms }) =>
		source === "extended"
			? {
					ts: `${iso(end).slice(0, 19)}Z`,
					ms_played: ms,
					master_metadata_track_name: song.name,
					master_metadata_album_artist_name: song.artist,
					master_metadata_album_album_name: "LP",
					spotify_track_uri: uri(song),
					platform: "Windows 10",
				}
			: {
					endTime: iso(end).slice(0, 16).replace("T", " "),
					artistName: song.artist,
					trackName: song.name,
					msPlayed: ms,
				},
	);
	const builder = new DatasetBuilder(ds);
	ingestRecords(`${source}.json`, records, builder);
	return builder.finish();
}

/** Up to 1.3.0, of an export's plays of one song in the same or the next minute, only the first was kept. */
function thinned(plays: Play[]): Play[] {
	const kept: Play[] = [];
	const minute = (play: Play) => Math.floor(play.end / 60_000);
	for (const play of plays)
		if (!kept.some((k) => k.song === play.song && minute(play) - minute(k) <= 1)) kept.push(play);
	return kept;
}

/** Each play in the history as "second it ended|time played|song", in order. */
const contents = (ds: Dataset) =>
	Array.from(ds.ts, (t, i) => `${Math.floor(t / 1000)}|${ds.ms[i]}|${ds.tracks[ds.track[i]].n}`).sort();

/** How many plays of each song. */
function count(names: string[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const name of names) out[name] = (out[name] ?? 0) + 1;
	return out;
}

describe("the same plays from more than one source", () => {
	it("are what was played once the whole extended history is in, whatever part of them was there before", () => {
		for (let seed = 1; seed <= 300; seed++) {
			const rand = random(seed);
			const plays = listen(rand, true);
			let ds = emptyDataset("me");
			const steps: string[] = [];
			for (let i = Math.floor(rand() * 5); i >= 0; i--) {
				const source = SOURCES[Math.floor(rand() * 3)];
				// An export goes up to the day it was made; the app was open now and then.
				const to = Math.ceil(rand() * plays.length);
				const part = plays.slice(source === "synced" ? Math.floor(rand() * to) : 0, to);
				const old = source !== "synced" && rand() < 0.3;
				ds = add(ds, source, old ? thinned(part) : part);
				steps.push(`${source}${old ? " by 1.3.0" : ""} to ${to}`);
			}
			ds = add(ds, "extended", plays);
			const played = plays.map(({ song, end, ms }) => `${Math.floor(end / 1000)}|${ms}|${song.name}`).sort();
			expect(contents(ds), `seed ${seed}: ${steps.join(", ")}`).toEqual(played);
			expect(ds.flags.some((f) => f & FLAG.estimated)).toBe(false);
		}
	});

	it("are each counted once, in any order and imported or synced again", () => {
		for (let seed = 1; seed <= 300; seed++) {
			const rand = random(seed);
			const plays = listen(rand, false);
			let ds = emptyDataset("me");
			const steps: Source[] = [];
			for (let i = 0; i < 5; i++) {
				steps.push(SOURCES[Math.floor(rand() * 3)]);
				ds = add(ds, steps[i], plays);
				const known = steps.some((s) => s !== "synced") ? plays : plays.filter(listed);
				expect(count(contents(ds).map((c) => c.split("|")[2])), `seed ${seed}: ${steps.join(", ")}`).toEqual(
					count(known.map((p) => p.song.name)),
				);
			}
		}
	});
});
