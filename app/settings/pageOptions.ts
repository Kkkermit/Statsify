/**
 * The parts of the layout (`layout.ts`) that pages other than the Overview read, and the sidebar
 * as Settings edits it, checked as they're read. Apart from `layout.ts` so that this code loads
 * with those pages and not at start-up.
 */
import { useMemo } from "react";
import { MOBILE_TABS } from "../components/layout/nav";
import { asRecord, bool, pick } from "../lib/validate";
import {
	isLayoutId,
	NAV_PATHS,
	sanitizeOverview,
	setLayout,
	useLayout,
	type CardOptions,
	type CardsPage,
	type Layout,
	type NavPrefs,
	type ReleasesPrefs,
	type SectionPrefs,
	type SectionsPage,
	type SongListOptions,
} from "./layout";
import { sanitizeStart } from "./start";

export const DEFAULT_SONGS: SongListOptions = { density: "comfortable", album: true, added: true, duration: true };
export const DEFAULT_CARDS: CardOptions = { view: "grid", size: "large" };
export const DEFAULT_RELEASES: ReleasesPrefs = { days: 30, kinds: "all", background: true };
const SECTION_PAGES: readonly SectionsPage[] = ["insights", "spotify-data", "now-playing", "artist"];
const CARD_PAGES: readonly CardsPage[] = ["library", "top", "releases"];

/** The distinct strings in `v` that pass `ok`, at most `max` of them. */
const strings = (v: unknown, ok: (s: string) => boolean, max = 32): string[] =>
	[
		...new Set((Array.isArray(v) ? v.slice(0, 64) : []).filter((s): s is string => typeof s === "string" && ok(s))),
	].slice(0, max);

/**
 * `saved` kept to the ids in `defaults`. An id it lacks (one added in a later version) goes after
 * the one that comes before it by default.
 */
export function mergeOrder(saved: readonly string[], defaults: readonly string[]): string[] {
	const out = [...new Set(saved.filter((id) => defaults.includes(id)))];
	defaults.forEach((id, i) => {
		if (!out.includes(id)) out.splice(i ? out.indexOf(defaults[i - 1]) + 1 : 0, 0, id);
	});
	return out;
}

export const defaultNav = (): NavPrefs => ({ order: [...NAV_PATHS], hidden: [], tabs: [...MOBILE_TABS] });

export function sanitizeNav(raw: unknown): NavPrefs {
	const r = asRecord(raw) ?? {};
	const tabs = strings(r.tabs, (p) => NAV_PATHS.includes(p), 4);
	return {
		order: mergeOrder(
			strings(r.order, (p) => NAV_PATHS.includes(p)),
			NAV_PATHS,
		),
		// Settings stays: it's where a hidden page is shown again.
		hidden: strings(r.hidden, (p) => p !== "/settings" && NAV_PATHS.includes(p)),
		tabs: Array.isArray(r.tabs) && r.tabs.length === 4 && tabs.length === 4 ? tabs : [...MOBILE_TABS],
	};
}

/** Ids the page doesn't know are kept here, for a newer version; `useSections` leaves them out. */
export function sanitizeSections(raw: unknown): Layout["sections"] {
	const out: Layout["sections"] = {};
	for (const page of SECTION_PAGES) {
		const s = asRecord(asRecord(raw)?.[page]);
		if (s) out[page] = { order: strings(s.order, isLayoutId), hidden: strings(s.hidden, isLayoutId) };
	}
	return out;
}

function sanitizeSongs(raw: unknown): SongListOptions {
	const r = asRecord(raw) ?? {};
	const d = DEFAULT_SONGS;
	return {
		density: pick(r.density, ["comfortable", "compact"], d.density),
		album: bool(r.album, d.album),
		added: bool(r.added, d.added),
		duration: bool(r.duration, d.duration),
	};
}

function sanitizeCards(raw: unknown): Layout["cards"] {
	const out: Layout["cards"] = {};
	for (const page of CARD_PAGES) {
		const c = asRecord(asRecord(raw)?.[page]);
		if (c)
			out[page] = {
				view: pick(c.view, ["grid", "list"], DEFAULT_CARDS.view),
				size: pick(c.size, ["small", "large"], DEFAULT_CARDS.size),
			};
	}
	return out;
}

function sanitizeReleases(raw: unknown): ReleasesPrefs {
	const r = asRecord(raw) ?? {};
	const d = DEFAULT_RELEASES;
	return {
		days: pick(r.days, [7, 14, 30, 90] as const, d.days),
		kinds: pick(r.kinds, ["all", "albums", "singles"] as const, d.kinds),
		background: bool(r.background, d.background),
	};
}

/** The whole layout with every part checked, for tests: the app reads each part by itself. */
export function sanitizeLayout(raw: unknown): Layout {
	const r = asRecord(raw) ?? {};
	return {
		overview: sanitizeOverview(r.overview),
		sections: sanitizeSections(r.sections),
		songs: sanitizeSongs(r.songs),
		cards: sanitizeCards(r.cards),
		nav: sanitizeNav(r.nav),
		releases: sanitizeReleases(r.releases),
		start: sanitizeStart(r.start),
	};
}

/** The sidebar and phone tabs, checked, for Settings. The shell reads them with `useNavPrefs`. */
export function useCheckedNav(): NavPrefs {
	const raw = useLayout((s) => s.nav);
	return useMemo(() => sanitizeNav(raw), [raw]);
}
export const setNavPrefs = (patch: Partial<NavPrefs>): void =>
	setLayout({ nav: sanitizeNav({ ...sanitizeNav(useLayout.getState().nav), ...patch }) });

/**
 * A page's sections in the order to show them, and those hidden. `defaults` is every section the
 * page knows, in its default order.
 */
export function useSections(page: SectionsPage, defaults: readonly string[]): SectionPrefs {
	const raw = useLayout((s) => s.sections);
	const key = defaults.join();
	return useMemo(() => {
		const saved = sanitizeSections(raw)[page];
		return {
			order: mergeOrder(saved?.order ?? [], defaults),
			hidden: (saved?.hidden ?? []).filter((id) => defaults.includes(id)),
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `defaults`, which a page may write inline (a new array every render).
	}, [raw, page, key]);
}
/** Save a page's sections; null puts them back to the default. */
export function setSections(page: SectionsPage, prefs: SectionPrefs | null): void {
	const sections = sanitizeSections(useLayout.getState().sections);
	if (prefs) sections[page] = { order: [...prefs.order], hidden: [...prefs.hidden] };
	else delete sections[page];
	setLayout({ sections: sanitizeSections(sections) });
}

/** Shared by every song list. */
export function useSongListOptions(): SongListOptions {
	const raw = useLayout((s) => s.songs);
	return useMemo(() => sanitizeSongs(raw), [raw]);
}
export const setSongListOptions = (patch: Partial<SongListOptions>): void =>
	setLayout({ songs: sanitizeSongs({ ...sanitizeSongs(useLayout.getState().songs), ...patch }) });

export function useCardOptions(page: CardsPage): CardOptions {
	const raw = useLayout((s) => s.cards);
	return useMemo(() => sanitizeCards(raw)[page] ?? DEFAULT_CARDS, [raw, page]);
}
export function setCardOptions(page: CardsPage, patch: Partial<CardOptions>): void {
	const cards = sanitizeCards(useLayout.getState().cards);
	setLayout({ cards: sanitizeCards({ ...cards, [page]: { ...DEFAULT_CARDS, ...cards[page], ...patch } }) });
}

export function useReleasesPrefs(): ReleasesPrefs {
	const raw = useLayout((s) => s.releases);
	return useMemo(() => sanitizeReleases(raw), [raw]);
}
export const getReleasesPrefs = (): ReleasesPrefs => sanitizeReleases(useLayout.getState().releases);
export const setReleasesPrefs = (patch: Partial<ReleasesPrefs>): void =>
	setLayout({ releases: sanitizeReleases({ ...getReleasesPrefs(), ...patch }) });
