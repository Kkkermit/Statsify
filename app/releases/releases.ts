/**
 * What counts as a new release, and how releases are kept, merged, grouped and counted: pure
 * functions over the artists' lists the scan brings back (`scan.ts`). Days are local calendar
 * days, DST-safe, as in the rest of the app.
 */
import type { ArtistAlbum, ArtistRef, SpotifyImage } from "../spotify/types";

export type ReleaseKind = "album" | "single";

/** Spotify lists EPs as singles, and so does Statsify. */
export const kindLabel = (kind: ReleaseKind) => (kind === "album" ? "Album" : "Single");

export interface Release {
	id: string;
	name: string;
	uri: string;
	kind: ReleaseKind;
	/** As Spotify gives it: "2026-12-20", or "2026-12" for one known only by its month. */
	date: string;
	/** Local midnight of the release day (the 1st, for a month). */
	day: number;
	images: SpotifyImage[];
	artists: ArtistRef[];
	tracks: number | null;
	/** When Statsify first found it: what's new since someone last looked. */
	foundAt: number;
}

/** How long a release is kept after it came out. */
export const KEEP_DAYS = 120;

/** The periods to show, in days. */
export const PERIODS = [7, 14, 30, 90] as const;
export type Period = (typeof PERIODS)[number];
export type KindFilter = "all" | "albums" | "singles";

/** Local midnight `days` calendar days after `t`'s day (negative: before). */
export function dayOffset(t: number, days: number): number {
	const d = new Date(t);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

export const startOfDay = (t: number) => dayOffset(t, 0);

const startOfMonth = (t: number) => {
	const d = new Date(t);
	return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
};

/** The day a Spotify release date names, when it names a day or a month (a year alone is too vague). */
export function releaseDay(date: string): { day: number; precision: "day" | "month" } | null {
	const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(date);
	if (!m) return null;
	const [year, month, dayOfMonth] = [Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : 1];
	const d = new Date(year, month, dayOfMonth);
	// "2026-02-31" would roll over into March.
	if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== dayOfMonth) return null;
	return { day: d.getTime(), precision: m[3] ? "day" : "month" };
}

/** Spotify calls an EP a single; anything else (compilations) isn't a new release. */
function kindOf(album: ArtistAlbum): ReleaseKind | null {
	if (album.group === "compilation" || album.group === "appears_on") return null;
	if (album.albumType === "album") return "album";
	return album.albumType === "single" || album.albumType === "ep" ? "single" : null;
}

const ID = /^[A-Za-z0-9]{1,64}$/;

/**
 * An album or single from an artist's list as a release that can count as new: out by today, not
 * older than KEEP_DAYS, and dated to the day, or to the month when that month is this one.
 */
export function toRelease(album: ArtistAlbum, now: number, foundAt: number): Release | null {
	const kind = kindOf(album);
	const when = album.releaseDate ? releaseDay(album.releaseDate) : null;
	if (!kind || !when || !ID.test(album.id)) return null;
	const today = startOfDay(now);
	if (when.day > today || when.day < dayOffset(today, -KEEP_DAYS)) return null;
	if (when.precision === "month" && when.day !== startOfMonth(today)) return null;
	return {
		id: album.id,
		name: album.name,
		uri: album.uri || `spotify:album:${album.id}`,
		kind,
		date: album.releaseDate as string,
		day: when.day,
		images: album.images,
		artists: album.artists,
		tracks: album.totalTracks,
		foundAt,
	};
}

/**
 * An artist's releases after a check: those found again keep when they were first found; new
 * ones are found now, or, on an artist's first check, when they came out (they're no news to
 * someone who hasn't looked before). Releases the list no longer shows stay until KEEP_DAYS.
 */
export function mergeReleases(
	kept: readonly Release[],
	found: readonly ArtistAlbum[],
	now: number,
	firstCheck: boolean,
): Release[] {
	const byId = new Map(kept.map((r) => [r.id, r]));
	const out = new Map<string, Release>();
	for (const album of found) {
		const before = byId.get(album.id);
		const release = toRelease(album, now, before?.foundAt ?? now);
		if (!release) continue;
		if (!before && firstCheck) release.foundAt = Math.min(now, release.day);
		out.set(release.id, release);
	}
	const oldest = dayOffset(startOfDay(now), -KEEP_DAYS);
	for (const r of kept) if (!out.has(r.id) && r.day >= oldest) out.set(r.id, r);
	return [...out.values()];
}

/**
 * A name as two copies of a release share it: Spotify lists clean and explicit versions, and copies
 * per market. One of symbols or emoji alone ("÷", "+") is only the same as itself.
 */
const sameName = (name: string) =>
	name
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim() || name.trim();

/** Of two copies, the one to show: dated to the day, with more songs, then a fixed choice. */
function better(a: Release, b: Release): Release {
	if (a.date.length !== b.date.length) return a.date.length > b.date.length ? a : b;
	if ((a.tracks ?? 0) !== (b.tracks ?? 0)) return (a.tracks ?? 0) > (b.tracks ?? 0) ? a : b;
	return a.id < b.id ? a : b;
}

/**
 * One of each release, newest first: by id (an album shared by two artists comes from both), then
 * by main artist, name and kind (the same release twice under different ids).
 */
export function dedupe(releases: Iterable<Release>): Release[] {
	const byKey = new Map<string, Release>();
	const byId = new Map<string, Release>();
	for (const r of releases) {
		const same = byId.get(r.id);
		const found = same ? { ...same, foundAt: Math.min(same.foundAt, r.foundAt) } : r;
		byId.set(r.id, found);
	}
	for (const r of byId.values()) {
		const key = `${r.artists[0]?.id ?? ""}\u0000${sameName(r.name)}\u0000${r.kind}`;
		const other = byKey.get(key);
		byKey.set(key, other ? { ...better(other, r), foundAt: Math.min(other.foundAt, r.foundAt) } : r);
	}
	return [...byKey.values()].sort((a, b) => b.day - a.day || b.foundAt - a.foundAt || a.name.localeCompare(b.name));
}

/** Out within the last `days` days. One known only by its month counts while that month lasts. */
export function isWithin(release: Release, days: number, now: number): boolean {
	if (release.date.length === 7) return release.day === startOfMonth(now);
	return release.day >= dayOffset(startOfDay(now), -days) && release.day <= now;
}

export function matchesKind(release: Release, kinds: KindFilter): boolean {
	return kinds === "all" || (kinds === "albums" ? release.kind === "album" : release.kind === "single");
}

/** The releases to show for a period and kind, newest first (as `dedupe` leaves them). */
export function visibleReleases(releases: readonly Release[], days: number, kinds: KindFilter, now: number): Release[] {
	return releases.filter((r) => isWithin(r, days, now) && matchesKind(r, kinds));
}

export type GroupLabel = "This week" | "Last week" | "Earlier";

/** Releases under This week (from Monday), Last week and Earlier, leaving out empty groups. */
export function groupByWeek(releases: readonly Release[], now: number): { label: GroupLabel; releases: Release[] }[] {
	const today = startOfDay(now);
	const monday = dayOffset(today, -((new Date(today).getDay() + 6) % 7));
	const lastMonday = dayOffset(monday, -7);
	const groups: { label: GroupLabel; releases: Release[] }[] = [
		{ label: "This week", releases: [] },
		{ label: "Last week", releases: [] },
		{ label: "Earlier", releases: [] },
	];
	for (const r of releases) groups[r.day >= monday ? 0 : r.day >= lastMonday ? 1 : 2].releases.push(r);
	return groups.filter((g) => g.releases.length > 0);
}

/** How many of the releases shown were found after `seenAt` (none for someone who hasn't looked yet). */
export function countUnseen(releases: readonly Release[], seenAt: number | undefined): number {
	if (seenAt === undefined) return 0;
	return releases.reduce((n, r) => n + (r.foundAt > seenAt ? 1 : 0), 0);
}
