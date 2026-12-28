/**
 * How Statsify is laid out on this device, in a persisted store of its own (`ss.layout`): 1.3.0
 * rewrites `ss.settings` without the fields it doesn't know, which would lose a layout kept there.
 *
 * Start-up holds this file, so it checks only the Overview's widgets as the store loads. Every
 * other part is kept as stored, so a newer version's survives this one, and checked where it's
 * read (`start.ts`, `pageOptions.ts`).
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { MOBILE_TABS, NAV } from "../components/layout/nav";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { asRecord } from "../lib/validate";
import type { TimeRange } from "../spotify/types";

/** Every widget's name, in the gallery's order. */
export const WIDGET_TITLES = {
	"now-playing": "Now playing",
	"key-stats": "Key stats",
	"top-tracks": "Top tracks",
	recent: "Recently played",
	"top-artists": "Top artists",
	"listening-clock": "Listening clock",
	"new-releases": "New releases",
	pinned: "Pinned",
	playlist: "Playlist",
	"this-week": "This week",
	"on-this-day": "On this day",
	"never-played": "Saved, never played",
	"top-genres": "Top genres",
	"top-albums": "Top albums",
	"quick-links": "Quick links",
};
export type WidgetType = keyof typeof WIDGET_TITLES;
export const WIDGET_TYPES = Object.keys(WIDGET_TITLES) as WidgetType[];

/** Types the Overview can hold more than once. */
export const REPEATABLE_WIDGETS: readonly WidgetType[] = ["top-tracks", "top-artists", "playlist", "top-albums"];
export const MAX_WIDGETS = 16;

export type WidgetOptions = {
	range?: TimeRange;
	rows?: 6 | 10;
	playlistId?: string;
	playlistName?: string;
};

export interface WidgetInstance {
	/** `^[a-z0-9-]{1,24}$`. A default widget's id is its type. */
	id: string;
	type: WidgetType;
	width: "full" | "half";
	/** Checked as the store loads; `widgetOptions` gives them their types. */
	options: Readonly<Record<string, unknown>>;
}

export type StartPath =
	"/" | "/top/tracks" | "/streams" | "/recent" | "/insights" | "/library" | "/search" | "/now-playing" | "/releases";
export type StartItemKind = "playlist" | "album" | "artist" | "folder";
/** Where Statsify opens: a page, or an item of one account (`demo`, or `user:<id>`). */
export type StartPage =
	{ kind: "page"; path: StartPath } | { kind: StartItemKind; id: string; name: string; account: string };

/** Pages whose sections can be moved and hidden. */
export type SectionsPage = "insights" | "spotify-data" | "now-playing" | "artist";
export interface SectionPrefs {
	order: string[];
	hidden: string[];
}

export interface SongListOptions {
	density: "comfortable" | "compact";
	album: boolean;
	added: boolean;
	duration: boolean;
}

export type CardsPage = "library" | "top" | "releases";
export interface CardOptions {
	view: "grid" | "list";
	size: "small" | "large";
}

export interface NavPrefs {
	/** Every sidebar path; each keeps to its group. */
	order: string[];
	/** Paths left out of the sidebar and the More sheet. */
	hidden: string[];
	/** The phone's four tabs. */
	tabs: string[];
}

export interface ReleasesPrefs {
	days: 7 | 14 | 30 | 90;
	kinds: "all" | "albums" | "singles";
	/** Check once a day in the background. */
	background: boolean;
}

export interface Layout {
	/** In reading order. */
	overview: WidgetInstance[];
	sections: Partial<Record<SectionsPage, SectionPrefs>>;
	songs: SongListOptions;
	cards: Partial<Record<CardsPage, CardOptions>>;
	nav: NavPrefs;
	releases: ReleasesPrefs;
	start: StartPage;
}

/** The Overview's widgets, checked, and every other part as stored. */
type LayoutState = Pick<Layout, "overview"> & {
	nav?: unknown;
	start?: unknown;
	sections?: unknown;
	songs?: unknown;
	cards?: unknown;
	releases?: unknown;
};

const widget = (type: WidgetType, width: WidgetInstance["width"] = "full"): WidgetInstance => ({
	id: type,
	type,
	width,
	options: {},
});

export const DEFAULT_OVERVIEW: readonly WidgetInstance[] = [
	widget("now-playing"),
	widget("key-stats"),
	widget("top-tracks", "half"),
	widget("recent", "half"),
	widget("top-artists"),
	widget("listening-clock"),
];
export const defaultOverview = (): WidgetInstance[] => DEFAULT_OVERVIEW.map((w) => ({ ...w }));

/** Whether `v` can be a widget's or a section's id. */
export const isLayoutId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9-]{1,24}$/.test(v);

/** The most a part of the layout may take as stored, in characters of JSON. */
const MAX_PART = 20_000;
/** How deep a part may nest; Statsify's go four levels at most. */
const MAX_DEPTH = 16;

/** Whether `v` nests no deeper than `max`. Not recursive, as `v` may nest thousands deep. */
function shallow(v: unknown, max: number): boolean {
	const stack: [unknown, number][] = [[v, 0]];
	for (let item = stack.pop(); item; item = stack.pop()) {
		const [value, depth] = item;
		if (!value || typeof value !== "object") continue;
		if (depth >= max) return false;
		for (const child of Object.values(value)) if (child && typeof child === "object") stack.push([child, depth + 1]);
	}
	return true;
}

/**
 * `v`, if it can be kept as stored. Nested too deep it would make every later change of the layout
 * throw, and huge it would be written again with each. A "__proto__" key is dropped: Zustand copies
 * the state, which would make it the state's prototype.
 */
function asStored<T>(v: T, max: number): T | undefined {
	// JSON.stringify can write back what is nested far deeper than the engine can then copy or walk.
	if (!shallow(v, MAX_DEPTH)) return undefined;
	try {
		const json = JSON.stringify(v);
		if (json === undefined || json.length > max) return undefined;
	} catch {
		return undefined;
	}
	const r = asRecord(v);
	return r && Object.hasOwn(r, "__proto__")
		? (Object.fromEntries(Object.entries(r).filter(([k]) => k !== "__proto__")) as T)
		: v;
}

type WidgetOption = "range" | "rows" | "playlist";
const WIDGET_OPTIONS: Partial<Record<WidgetType, readonly WidgetOption[]>> = {
	"top-tracks": ["range", "rows"],
	recent: ["rows"],
	"top-artists": ["range"],
	playlist: ["playlist", "rows"],
	"top-genres": ["range"],
	"top-albums": ["range", "rows"],
	"new-releases": ["rows"],
};
export const RANGES: readonly TimeRange[] = ["short_term", "medium_term", "long_term"];
/** Whether `v` is shaped as a Spotify id, so it can't lead an address or a request elsewhere. */
export const isItemId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9]{1,64}$/.test(v);

export const widgetTakes = (type: WidgetType, option: WidgetOption): boolean =>
	WIDGET_OPTIONS[type]?.includes(option) ?? false;

/** The options the widget's type takes that are well formed. One missing means the widget's default. */
export function widgetOptions({ type, options: o }: Pick<WidgetInstance, "type" | "options">): WidgetOptions {
	const out: WidgetOptions = {};
	if (widgetTakes(type, "range") && RANGES.includes(o.range as TimeRange)) out.range = o.range as TimeRange;
	if (widgetTakes(type, "rows") && (o.rows === 6 || o.rows === 10)) out.rows = o.rows;
	if (widgetTakes(type, "playlist") && isItemId(o.playlistId)) {
		out.playlistId = o.playlistId;
		if (typeof o.playlistName === "string" && o.playlistName) out.playlistName = o.playlistName.slice(0, 300);
	}
	return out;
}

/**
 * The Overview's widgets, checked: known types, distinct well-formed ids, a type twice only if it
 * may be. What isn't a list, or holds only junk, gives the default; an empty list was someone's
 * choice and stays empty.
 */
export function sanitizeOverview(raw: unknown): WidgetInstance[] {
	if (!Array.isArray(raw)) return defaultOverview();
	const out: WidgetInstance[] = [];
	for (const item of raw.slice(0, 64)) {
		const { id, type, width, options } = asRecord(item) ?? {};
		if (
			out.length < MAX_WIDGETS &&
			isLayoutId(id) &&
			WIDGET_TYPES.includes(type as WidgetType) &&
			!out.some((w) => w.id === id || (w.type === type && !REPEATABLE_WIDGETS.includes(w.type)))
		)
			out.push({
				id,
				type: type as WidgetType,
				width: width === "half" ? "half" : "full",
				options: widgetOptions({ type: type as WidgetType, options: asRecord(options) ?? {} }),
			});
	}
	return raw.length && !out.length ? defaultOverview() : out;
}

export const useLayout = create<LayoutState>()(
	persist((): LayoutState => ({ overview: defaultOverview() }), {
		name: "ss.layout",
		version: 1,
		migrate: anyVersion,
		storage: createJSONStorage(() => appStorage),
		merge: (persisted) => {
			const stored = asRecord(persisted) ?? {};
			const parts: Record<string, unknown> = {};
			for (const [key, value] of Object.entries(stored)) {
				const kept = key === "__proto__" || key === "overview" ? undefined : asStored(value, MAX_PART);
				if (kept !== undefined) parts[key] = kept;
			}
			// Nothing is kept from memory: a part storage no longer has was reset in another tab.
			return { ...parts, overview: sanitizeOverview(stored.overview) };
		},
	}),
);
followOtherTabs(useLayout);

export function setLayout(patch: Partial<LayoutState>): void {
	useLayout.setState(patch);
}

export const useOverviewWidgets = (): WidgetInstance[] => useLayout((s) => s.overview);
export const setOverviewWidgets = (overview: WidgetInstance[]): void =>
	setLayout({ overview: sanitizeOverview(overview) });

export const setWidgetOptions = (id: string, patch: WidgetOptions): void =>
	setOverviewWidgets(
		useLayout.getState().overview.map((w) => (w.id === id ? { ...w, options: { ...w.options, ...patch } } : w)),
	);

/**
 * Rows of the Overview: half-width widgets pair up in order, and one without a partner spans its
 * row. Never `grid-auto-flow: dense` or CSS `order`: reading order must be the order seen.
 */
export function overviewRows<T extends Pick<WidgetInstance, "width">>(widgets: readonly T[]): T[][] {
	const rows: T[][] = [];
	for (const w of widgets) {
		const last = rows.at(-1);
		if (w.width === "half" && last?.length === 1 && last[0].width === "half") last.push(w);
		else rows.push([w]);
	}
	return rows;
}

export const NAV_PATHS = NAV.map((n) => n.to);
const list = (v: unknown): string[] => (Array.isArray(v) ? v : []);

/**
 * The sidebar's order and hidden pages and the phone's tabs, for the shell. The order and the
 * hidden pages come as stored: `arrangeNav` only compares them with its own paths.
 */
export function useNavPrefs(): NavPrefs {
	const nav = asRecord(useLayout((s) => s.nav));
	const tabs = list(nav?.tabs);
	return {
		order: list(nav?.order),
		hidden: list(nav?.hidden),
		tabs:
			tabs.length === 4 && new Set(tabs).size === 4 && tabs.every((p) => NAV_PATHS.includes(p)) ? tabs : MOBILE_TABS,
	};
}
