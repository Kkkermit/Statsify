/** Reading values out of an export's JSON, whose keys and formats have changed over the years. */
import { text, uri, type Obj } from "./parts";

/** Only the letters, so "Playlist_1 (2)" and "playlist1" are one name. */
export const letters = (name: string) =>
	name
		.normalize("NFKD")
		.toLowerCase()
		.replace(/[^a-z]/g, "");

export const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

/** The array in `v`: itself, the first of `keys` holding one, or the first property that does. */
export function rows(v: unknown, ...keys: string[]): unknown[] {
	if (Array.isArray(v)) return v;
	if (!isObj(v)) return [];
	for (const k of keys) if (Array.isArray(v[k])) return v[k];
	return Object.values(v).find((x) => Array.isArray(x)) ?? [];
}

/** The text under the first of `keys` that has any. */
export function str(x: Obj, ...keys: string[]): string | null {
	for (const k of keys) {
		const found = text(x[k]);
		if (found) return found;
	}
	return null;
}

/** The number, zero or more, under the first of `keys` that has one (some come as text). Not rounded. */
export function num(x: Obj, ...keys: string[]): number | null {
	for (const k of keys) {
		const v = x[k];
		const n = typeof v === "string" && /^\d{1,15}(\.\d+)?$/.test(v) ? Number(v) : v;
		if (typeof n === "number" && n >= 0 && Number.isFinite(n)) return n;
	}
	return null;
}

/** The Spotify URI under one of `keys`, or under the usual ones. */
export const link = (x: Obj, ...keys: string[]): string | null => {
	for (const k of [...keys, "uri", "spotifyUri"]) if (uri(x[k])) return x[k] as string;
	return null;
};

export const ISO_DAY = /^(\d{4})-(\d\d)-(\d\d)/;
const TIME =
	/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?)?\s*(Z|UTC|[+-]\d\d:?\d\d)?(?:\[[^\]]*\])?$/i;

/**
 * Epoch ms of a time as exports write it: ISO, "…Z[UTC]", "2024-03-01 18:05" (UTC), or an epoch time in
 * seconds to microseconds. A day alone is noon UTC, which is that day almost everywhere.
 */
export function parseTime(v: unknown): number | null {
	if (typeof v === "string" && /^\d{9,16}$/.test(v)) return parseTime(Number(v));
	if (typeof v === "number") {
		const ms = v < 1e11 ? v * 1000 : v < 1e14 ? v : v / 1000;
		return ms >= Date.UTC(2006, 0) && ms < Date.UTC(2100, 0) ? Math.round(ms) : null;
	}
	const m = typeof v === "string" && v.length <= 80 ? TIME.exec(v.trim()) : null;
	if (!m) return null;
	const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const midnight = new Date(Date.UTC(year, month - 1, day));
	if (midnight.getUTCMonth() !== month - 1 || midnight.getUTCDate() !== day) return null;
	let at = midnight.getTime() + (m[4] ? Number(m[4]) : 12) * 3_600_000;
	at += Number(m[5] ?? 0) * 60_000 + Number(m[6] ?? 0) * 1000 + Number((m[7] ?? "0").slice(0, 3).padEnd(3, "0"));
	const zone = /^([+-])(\d\d):?(\d\d)$/.exec(m[8] ?? "");
	if (zone) at -= Number(`${zone[1]}1`) * (Number(zone[2]) * 60 + Number(zone[3])) * 60_000;
	return parseTime(at);
}
