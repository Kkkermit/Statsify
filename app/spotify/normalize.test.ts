import { describe, expect, it } from "vitest";
import * as N from "./normalize";

describe("normalisers", () => {
	const rawTrack = {
		id: "t1",
		type: "track",
		name: "Song",
		uri: "spotify:track:t1",
		duration_ms: 180000,
		explicit: true,
		artists: [{ id: "a1", name: "Artist", uri: "spotify:artist:a1" }],
		album: { id: "al1", name: "Album", release_date: "1999-03-04", images: [{ url: "x", width: 64, height: 64 }] },
	};

	it("lists the queue up to an entry it can't read, so each song's place still counts the skips to it", () => {
		const second = { ...rawTrack, id: "t2", uri: "spotify:track:t2" };
		const q = N.queue({ currently_playing: rawTrack, queue: [second, null, rawTrack] });
		expect(q.upcoming.map((t) => t.uri)).toEqual(["spotify:track:t2"]);
		expect(q.currentUri).toBe("spotify:track:t1");
		expect(N.queue({ queue: Array.from({ length: 20 }, () => rawTrack) }).full).toBe(true);
		expect(N.queue({ queue: "nonsense" })).toEqual({ upcoming: [], currentUri: null, full: false });
	});

	it("keeps the song a relinked one plays in place of, so the player and the queue can be matched", () => {
		const relinked = { ...rawTrack, id: "t9", uri: "spotify:track:t9", linked_from: { id: "t1", uri: "spotify:track:t1", type: "track" } };
		expect(N.track(relinked)?.linkedFromUri).toBe("spotify:track:t1");
		expect(N.track(rawTrack)).not.toHaveProperty("linkedFromUri");
		expect(N.track({ ...rawTrack, linked_from: { uri: 7 } })).not.toHaveProperty("linkedFromUri");
		expect(N.queue({ currently_playing: relinked, queue: [] })).toEqual({ upcoming: [], currentUri: "spotify:track:t9", full: false, currentLinkedFrom: "spotify:track:t1" });
	});

	it("tolerates removed fields (popularity, followers, product)", () => {
		const t = N.track(rawTrack)!;
		expect(t.popularity).toBeNull();
		expect(t.album.releaseYear).toBe(1999);
		expect(N.artist({ id: "a", name: "A" }).followers).toBeNull();
		expect(N.user({ id: "u1", display_name: "U" })).toEqual({ id: "u1", displayName: "U", images: [] });
	});

	it("reads playlist totals from `items` (new) and `tracks` (legacy)", () => {
		expect(N.playlist({ id: "p", name: "P", items: { total: 12 } }).trackCount).toBe(12);
		expect(N.playlist({ id: "p", name: "P", tracks: { total: 7 } }).trackCount).toBe(7);
	});

	it("reads playlist entries from `item` (new) and `track` (legacy)", () => {
		expect(N.playlistItem({ added_at: "2024-01-01T00:00:00Z", item: rawTrack })?.track.id).toBe("t1");
		expect(N.playlistItem({ added_at: null, track: rawTrack })?.track.id).toBe("t1");
		expect(N.playlistItem({ track: null })).toBeNull();
	});

	it("maps podcast episodes to playable items", () => {
		const ep = N.track({ type: "episode", id: "e1", name: "Ep", uri: "spotify:episode:e1", duration_ms: 1000, show: { id: "s1", name: "Show" }, images: [] })!;
		expect(ep.kind).toBe("episode");
		expect(ep.artists[0].name).toBe("Show");
	});

	it("reads what the player refuses from `actions.disallows`, only where Spotify says true", () => {
		const state = (disallows: unknown) => N.playbackState({ is_playing: true, item: rawTrack, actions: { disallows } });
		expect(state({ skipping_next: true, seeking: true, toggling_shuffle: false, interrupting_playback: true })?.disallows).toEqual({ next: true, seek: true });
		expect(state({ resuming: true, skipping_prev: true, toggling_repeat_track: true })?.disallows).toEqual({ resume: true, previous: true, repeatTrack: true });
		expect(state({})).not.toHaveProperty("disallows");
		expect(state("all")).not.toHaveProperty("disallows");
	});

	it("tells an ad, which names no song, from nothing playing", () => {
		expect(N.playbackState({ is_playing: true, item: null, currently_playing_type: "ad" })).toMatchObject({ isPlaying: true, item: null, ad: true });
		expect(N.playbackState({ is_playing: true, item: rawTrack, currently_playing_type: "track" })).not.toHaveProperty("ad");
	});

	it("strips HTML from playlist descriptions", () => {
		expect(N.descriptionText('Chill &amp; <a href="spotify:x">focus</a> &#x27;n&#x27; study')).toBe("Chill & focus 'n' study");
	});

	it("leaves no tag behind in a description, however it is nested or cut off", () => {
		expect(N.descriptionText("a<scr<script>ipt>alert(1)</script>b")).toBe("aipt>alert(1)b");
		expect(N.descriptionText("<<script>script>x")).toBe("script>x");
		expect(N.descriptionText("before <script src=x")).toBe("before");
		for (const raw of ["a<scr<script>ipt>b", "<<script>script>", "x <iframe", "<!--<script>-->"]) expect(N.descriptionText(raw)).not.toContain("<");
		expect(N.descriptionText("Rock &lt;3 &amp; roll")).toBe("Rock <3 & roll");
	});
});

describe("normalisers against hostile JSON", () => {
	const junk: unknown[] = [
		null,
		undefined,
		0,
		-1,
		Number.NaN,
		"",
		"x".repeat(100_000),
		[],
		{},
		[null],
		{ length: 3 },
		true,
	];
	const nested = (v: unknown) => ({
		id: v,
		name: v,
		uri: v,
		type: v,
		images: [v, { url: v, width: v }],
		artists: [v, { id: v, name: v }],
		album: v,
		genres: [v, "rock", "rock"],
		tracks: { items: [v, {}], total: v },
		items: v,
		owner: v,
		show: v,
		release_date: v,
		duration_ms: v,
		followers: v,
		played_at: v,
		track: v,
		item: v,
	});

	it("never throws, and gives every field the type the UI expects", () => {
		for (const v of [...junk, ...junk.map(nested)]) {
			const t = N.track(v);
			if (t) {
				expect(typeof t.name).toBe("string");
				expect(t.artists.every((a) => typeof a.name === "string")).toBe(true);
				expect(t.album.images.every((img) => typeof img.url === "string")).toBe(true);
				expect(Number.isFinite(t.durationMs)).toBe(true);
			}
			const a = N.artist(v);
			expect(a.genres.every((g) => typeof g === "string" && g)).toBe(true);
			expect(new Set(a.genres).size).toBe(a.genres.length);
			const al = N.album(v);
			expect(al.tracks.every((x) => typeof x.id === "string")).toBe(true);
			expect(al.artists.every((x) => typeof x.name === "string")).toBe(true);
			expect(typeof N.playlist(v).name).toBe("string");
			expect(typeof N.user(v).displayName).toBe("string");
			N.playlistItem(v);
			N.recentPlay(v);
			N.device(v);
			N.playbackState(v);
			N.queue(v);
		}
	});

	it("leaves out a recent play whose time isn't a date", () => {
		const track = { id: "t", name: "T", artists: [{ id: "a", name: "A" }] };
		expect(N.recentPlay({ track, played_at: "2026-12-01T10:00:00Z" })?.playedAt).toBe("2026-12-01T10:00:00Z");
		expect(N.recentPlay({ track, played_at: "yesterday" })).toBeNull();
		expect(N.recentPlay({ track, played_at: "" })).toBeNull();
	});

	it("leaves out artists that are null instead of naming them Unknown artist", () => {
		expect(
			N.track({ id: "t", name: "T", artists: [null, { id: "a", name: "A" }] })?.artists.map((a) => a.name),
		).toEqual(["A"]);
	});
});
