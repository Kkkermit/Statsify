/** Reads Spotify's own recaps from an export: Wrapped, and Sound Capsule's months, weeks and highlights. */
import { baseName } from "../history/parse";
import { ISO_DAY, isObj, link, num, rows, str } from "./fields";
import { CAPS, fuller, label, momentKey, obj, says, text, uri, type Obj } from "./parts";
import type {
	Capsule,
	CapsuleMonth,
	CapsuleWeek,
	Moment,
	MomentKind,
	Parts,
	RecapEntry,
	Wrapped,
	WrappedMore,
} from "./types";

/** Whether anything in a file was recognised, or only some of it. */
export type Reading = boolean | "partly";

type EntryKind = "song" | "artist" | "album" | "genre";
const ENTRY_NAMES: Record<EntryKind, string[]> = {
	song: ["trackName", "track", "name", "title"],
	artist: ["artistName", "artist", "name"],
	album: ["albumName", "album", "name"],
	genre: ["genre", "genreName", "name"],
};
const LINK_KIND: Record<EntryKind, string> = { song: "track", artist: "artist", album: "album", genre: "genre" };

function readEntry(x: unknown, kind: EntryKind): RecapEntry | null {
	if (!isObj(x)) {
		const [alone, name] = [uri(x), label(x)];
		return alone || name ? { name, artist: null, uri: alone, streams: null, ms: null } : null;
	}
	const e: RecapEntry = {
		name: label(str(x, ...ENTRY_NAMES[kind])),
		artist: kind === "song" || kind === "album" ? str(x, "artistName", "artist") : null,
		uri: link(x, `${LINK_KIND[kind]}Uri`, `${LINK_KIND[kind]}URI`),
		streams: num(x, "streamCount", "streamcount", "count", "playCount", "streams"),
		ms: num(x, "msPlayed", "ms_played", "milliseconds") ?? millis(x, "secondsPlayed", "seconds_played"),
	};
	return e.name || e.uri ? e : null;
}
const readEntries = (v: unknown, kind: EntryKind, ...keys: string[]): RecapEntry[] =>
	rows(v, ...keys)
		.slice(0, CAPS.top)
		.flatMap((x) => readEntry(x, kind) ?? []);

const millis = (x: Obj, ...keys: string[]): number | null => {
	const seconds = num(x, ...keys);
	return seconds === null ? null : seconds * 1000;
};
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, CAPS.top) : []);

/** "Night Bus Collective" for "NIGHT_BUS_COLLECTIVE". */
const fromCode = (v: unknown): string | null =>
	label(v)
		?.replace(/_+/g, " ")
		.trim()
		.toLowerCase()
		.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()) ?? null;

const MONTHS = "january february march april may june july august september october november december".split(" ");

function readRace(v: unknown): WrappedMore["race"] {
	return array(v).flatMap((x) => {
		const artist = isObj(x) ? uri(x.artistUri) : null;
		if (!isObj(x) || !artist) return [];
		const ranks = Array<number | null>(12).fill(null);
		for (const m of array(x.monthsStats)) {
			const month = isObj(m) ? MONTHS.indexOf(str(m, "month")?.toLowerCase() ?? "") : -1;
			if (isObj(m) && month >= 0) ranks[month] = num(m, "rank");
		}
		return [{ uri: artist, ranks }];
	});
}

/** `listeningAge`: "late" of the decade its years of music start in. */
function readAge(x: Obj): WrappedMore["age"] {
	const [age, from] = [num(x, "listeningAge"), num(x, "windowStartYear")];
	if (!age) return null;
	const phase = /^(early|mid|late)$/i.exec(str(x, "decadePhase") ?? "")?.[0].toLowerCase();
	const decade = from !== null && from >= 1900 && from <= 2100 ? `${Math.floor(from / 10) * 10}s` : null;
	return { age, era: decade && [phase, decade].filter(Boolean).join(" ") };
}

function readMore(json: Obj): WrappedMore {
	const [party, artists, albums, club] = [obj(json.party), obj(json.topArtists), obj(json.topAlbums), obj(json.clubs)];
	const clubName = fromCode(club.userClub);
	const share = num(artists, "topNPercentileFan");
	return {
		artists: array(party.topArtistUris).flatMap((u) => uri(u) ?? []),
		albumsFinished: num(albums, "numCompletedAlbums"),
		// Wrapped only tells the closest fans: anything larger is on some other scale.
		fanShare: share !== null && share <= 0.2 ? share : null,
		daysListened: num(party, "totalNumListeningDays"),
		streak: num(party, "streakNumListeningDays"),
		artistsDiscovered: num(party, "numArtistsDiscovered"),
		age: readAge(obj(json.listeningAge)),
		club: clubName ? { name: clubName, role: fromCode(club.role) } : null,
		moods: {
			night: num(party, "percentListenedNight"),
			explicit: num(party, "percentListenedExplicit"),
			happy: num(party, "percentHappyTracks"),
			chill: num(party, "percentChillTracks"),
			party: num(party, "percentPartyTracks"),
		},
		tempo: num(party, "weightedMsAvgTempo") || null,
		race: readRace(obj(json.topArtistRace).topArtists),
		stories: array(obj(json.archiveReports).archiveReports).flatMap((x) => {
			const on = isObj(x) ? /^(\d{4})-?(\d\d)-?(\d\d)$/.exec(str(x, "columnQualifier", "date") ?? "") : null;
			const title = isObj(x) ? str(x, "title") : null;
			return isObj(x) && on && title
				? [{ day: on.slice(1).join("-"), title, text: text(x.description, CAPS.long) }]
				: [];
		}),
	};
}

/** What a highlight's figure is called, by its `highlightType`. */
const HIGHLIGHTS: Record<string, { kind: MomentKind; value?: (x: Obj) => number | null }> = {
	TIME_WELL_SPENT: { kind: "time" },
	MILESTONE: { kind: "milestone", value: (x) => millis(x, "milestoneListeningSeconds") },
	ON_REPEAT: { kind: "repeat", value: (x) => num(x, "streamCount") },
	PROPORTION_LISTENING_ENTITY: { kind: "share", value: (x) => num(x, "listeningPercentage") },
	FIRST_TO_DISCOVER: { kind: "early", value: (x) => num(x, "position") },
	STREAKS: { kind: "streak", value: (x) => num(x, "dayStreaks") },
	UNLIKE_COMBINATION: { kind: "pair" },
	YOU_STAND_OUT: { kind: "standout", value: (x) => millis(x, "secondsPlayed") },
};

/** Null for a kind of highlight Statsify doesn't know, or one without what it is about. */
function readMoment(type: string, date: string, x: Obj): Moment | null {
	const known = Object.hasOwn(HIGHLIGHTS, type) ? HIGHLIGHTS[type] : null;
	const day = ISO_DAY.exec(date)?.[0];
	const names = [x.entity, x.firstEntity, x.secondEntity, ...array(x.entities)].map((name) => ({ name, ms: null }));
	const items = array(x.items).filter(isObj);
	const about = [...names, ...items.map((i) => ({ name: i.entity, ms: millis(i, "secondsPlayed") }))].flatMap((a) => {
		const name = label(a.name);
		return name ? [{ name, ms: a.ms }] : [];
	});
	if (!known || !day || about.length < (known.kind === "pair" ? 2 : 1)) return null;
	return {
		day,
		kind: known.kind,
		about,
		value: known.value?.(x) ?? null,
		usual: millis(x, "marketAvgSecondsPlayed"),
		country: str(x, "country"),
		of: str(x, "dimension"),
	};
}

const DAY = 86_400_000;

/**
 * Whether recaps dated `dates` are a week's each, by their Mondays, or a month's. `recent` is for a file with
 * highlights, as those by the week are. Null for shorter ones, whose figures aren't those of either.
 */
function areWeeks(dates: string[], recent: boolean): boolean | null {
	const days = [...new Set(dates)].map((d) => Date.parse(d.slice(0, 10)) / DAY).sort((a, b) => a - b);
	const gap = Math.min(...days.slice(1).map((d, i) => d - days[i]));
	if (gap < 7) return null;
	if (gap < 28) return true;
	// Day 4 of 1970 was a Monday. The first of a month can be one too.
	const mondays = days.every((d) => d % 7 === 4);
	return mondays && (recent || !dates.every((d) => /^\d{4}-\d\d(-01|$)/.test(d)));
}

export class Recaps {
	private readonly wrapped = new Map<number, Wrapped>();
	private readonly months = new Map<string, CapsuleMonth>();
	private readonly weeks = new Map<string, CapsuleWeek>();
	private readonly moments = new Map<string, Moment>();

	/** Wrapped2024.json: the year is in its name, or in the day with the most listening. */
	readWrapped(name: string, json: unknown): boolean {
		if (!isObj(json)) return false;
		const [artists, tracks, genres] = [obj(json.topArtists), obj(json.topTracks), obj(json.topGenres)];
		const metrics = obj(json.yearlyMetrics);
		const day = ISO_DAY.exec(str(metrics, "mostListenedDay", "topDay") ?? "");
		const year = /20\d\d/.exec(baseName(name))?.[0] ?? day?.[1] ?? num(json, "year");
		if (!year || Number(year) < 2015 || Number(year) > 2100) return false;
		const minutes = num(metrics, "mostListenedDayMinutes");
		const total = num(metrics, "totalMinutesListened", "minutesListened");
		const topArtists = readEntries(json.topArtists, "artist", "topArtists", "topArtistUris");
		if (topArtists.length) topArtists[0].ms ??= num(artists, "topArtistMsPlayed");
		const w: Wrapped = {
			year: Number(year),
			ms: num(metrics, "totalMsListened", "msListened") ?? (total === null ? null : total * 60_000),
			topSongs: readEntries(json.topTracks, "song", "topTracks"),
			topArtists,
			topAlbums: readEntries(json.topAlbums, "album", "topAlbums"),
			topGenres: readEntries(json.topGenres, "genre", "topGenres").flatMap((g) => g.name ?? []),
			songs: num(tracks, "distinctTracksPlayed", "numUniqueTracks"),
			artists: num(artists, "numUniqueArtists", "distinctArtistsPlayed"),
			genres: num(genres, "totalNumGenres", "numGenres"),
			topDay: day ? { day: day[0], ms: minutes === null ? null : minutes * 60_000 } : null,
			more: readMore(json),
		};
		if (!says({ ...w, year: null })) return false;
		const before = this.wrapped.get(w.year);
		if (!before || fuller(w, before) > 0) this.wrapped.set(w.year, w);
		return true;
	}

	readCapsule(json: unknown): Reading {
		const highlights = isObj(json) ? this.readHighlights(json.highlights) : null;
		const recaps = this.readRecaps(isObj(json) ? json.stats : json, highlights !== null);
		if (highlights === null) return recaps ?? false;
		return recaps === false || highlights === false ? (recaps || highlights ? "partly" : false) : true;
	}

	/** A recap for each of the last months or, since 2026, weeks. Null when there are none in `v`. */
	private readRecaps(v: unknown, recent: boolean): boolean | null {
		const dated: { date: string; recap: Capsule }[] = [];
		const listed = array(v).filter(isObj);
		for (const x of listed) {
			const date = str(x, "date", "month", "week") ?? "";
			if (!/^\d{4}-\d\d/.test(date) || Number.isNaN(Date.parse(date.slice(0, 10)))) continue;
			const ms = num(x, "msPlayed") ?? millis(x, "secondsPlayed", "seconds_played");
			const streams = num(x, "streamCount", "streamcount", "streams");
			const recap: Capsule = {
				// A week says 0 plays however long was listened: Spotify didn't count them.
				streams: streams === 0 && ms ? null : streams,
				ms,
				topSongs: readEntries(x.topTracks ?? x.topSongs, "song"),
				topArtists: readEntries(x.topArtists, "artist"),
				topGenres: readEntries(x.topGenres, "genre"),
			};
			if (recap.streams || says({ ...recap, streams: null })) dated.push({ date, recap });
		}
		if (!dated.length) return listed.length ? false : null;
		const weekly = areWeeks(
			dated.map((d) => d.date),
			recent,
		);
		if (weekly === null) return false;
		for (const { date, recap } of dated)
			if (weekly) keepFuller(this.weeks, date.slice(0, 10), { week: date.slice(0, 10), ...recap });
			else keepFuller(this.months, date.slice(0, 7), { month: date.slice(0, 7), ...recap });
		return true;
	}

	/** Null when there are none in `v`, false when some couldn't be read. */
	private readHighlights(v: unknown): boolean | null {
		const all = (Array.isArray(v) ? v.slice(0, CAPS.moments) : []).filter(isObj);
		if (!all.length) return null;
		let whole = true;
		for (const h of all) {
			const [type, date] = [str(h, "highlightType", "type") ?? "", str(h, "date") ?? ""];
			// `{ highlightType: "STREAKS", streaksHighlight: {…} }`
			const x = Object.values(h).find(isObj) ?? {};
			if (type === "MONTHLY_RECAP" && /^\d{4}-\d\d/.test(date)) {
				const month = date.slice(0, 7);
				keepFuller(this.months, month, {
					month,
					streams: null,
					ms: millis(x, "totalSecondsPlayed"),
					topSongs: readEntries(x.topTracks, "song"),
					topArtists: readEntries(x.topArtists, "artist"),
					topGenres: [],
				});
				continue;
			}
			const moment = readMoment(type, date, x);
			if (!moment) whole = false;
			else if (this.moments.size < CAPS.moments) this.moments.set(momentKey(moment), moment);
		}
		return whole;
	}

	/** The entries that are a link alone, by it. */
	unnamed(): Map<string, RecapEntry[]> {
		const out = new Map<string, RecapEntry[]>();
		const years = [...this.wrapped.values()];
		for (const r of [...years, ...this.months.values(), ...this.weeks.values()])
			for (const e of [...r.topSongs, ...r.topArtists, ...("year" in r ? r.topAlbums : [])])
				if (e.uri && !e.name) {
					const same = out.get(e.uri);
					if (same) same.push(e);
					else out.set(e.uri, [e]);
				}
		return out;
	}

	finish(): Parts["recaps"] {
		const [wrapped, months, weeks, moments] = [this.wrapped, this.months, this.weeks, this.moments].map((m) => [
			...m.values(),
		]) as [Wrapped[], CapsuleMonth[], CapsuleWeek[], Moment[]];
		return { wrapped, months, weeks, moments };
	}
}

function keepFuller<T extends Capsule>(all: Map<string, T>, key: string, recap: T): void {
	const before = all.get(key);
	if (!before && all.size >= CAPS.recaps) return;
	if (!before || fuller(recap, before) > 0) all.set(key, recap);
}
