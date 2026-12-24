/**
 * How Statsify is laid out on this device: the Overview's widgets, the sidebar and the phone tabs,
 * the page the app opens on (start.ts), and other pages' sections, song lists, card pages and New
 * releases' preferences (pageOptions.ts). One persisted store, `ss.layout`, kept per device rather
 * than per account (only an item start page names the account it belongs to).
 *
 * It is a key of its own, not part of `ss.settings`: 1.3.0 rewrites settings without the fields it
 * doesn't know, so a layout kept there would be lost going back to 1.3.0 and forward again. A
 * missing key means the layout Statsify always had, so nothing needs migrating.
 *
 * This is the part start-up needs, kept small: the Overview's widgets (and their options) are
 * checked as the store loads, and the sidebar reads its order safely as stored (`useNavPrefs`).
 * Every other part is kept as stored, so a newer version's sidebar pages or start page survive an
 * older one, and checked where it's read, by code that loads with what reads it.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { MOBILE_TABS, NAV } from "../components/layout/nav";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import type { TimeRange } from "../spotify/types";

/** Every widget and what it's called: on its frame in customise mode, in the gallery (in this order) and in messages. */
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
	"top-genres": "Top genres",
	"top-albums": "Top albums",
	"quick-links": "Quick links",
};
export type WidgetType = keyof typeof WIDGET_TITLES;
export const WIDGET_TYPES = Object.keys(WIDGET_TITLES) as WidgetType[];

/** Types the Overview can hold more than once (with other options); any other type, once. */
export const REPEATABLE_WIDGETS: readonly WidgetType[] = ["top-tracks", "top-artists", "playlist", "top-albums"];
export const MAX_WIDGETS = 16;

export type WidgetOptions = {
	range?: TimeRange;
	rows?: 6 | 10;
	playlistId?: string;
	playlistName?: string;
};

export interface WidgetInstance {
	/** `^[a-z0-9-]{1,24}$`; a default widget's id is its type. */
	id: string;
	type: WidgetType;
	width: "full" | "half";
	/**
	 * Only those the widget's type takes, of the right kind (`widgetOptions`), checked as the store
	 * loads and with every change: storage can hold anything, and nothing else is written back.
	 * None means the widget's defaults (4 weeks, 6 rows).
	 */
	options: Readonly<Record<string, unknown>>;
}

/** The pages Statsify can open on (`START_PATHS` in start.ts). */
export type StartPath =
	"/" | "/top/tracks" | "/streams" | "/recent" | "/insights" | "/library" | "/search" | "/now-playing" | "/releases";
export type StartItemKind = "playlist" | "album" | "artist" | "folder";
/** Where Statsify opens: a page, or one playlist, album, artist or folder of one account (`demo`, or `user:<id>`). */
export type StartPage =
	{ kind: "page"; path: StartPath } | { kind: StartItemKind; id: string; name: string; account: string };

/** Pages whose sections can be put in another order and hidden. */
export type SectionsPage = "insights" | "now-playing" | "artist";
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
	/** Every sidebar path, in order (each keeps to its group). */
	order: string[];
	/** Paths left out of the sidebar and the More sheet; never Settings. */
	hidden: string[];
	/** The phone's four tabs, beside More. */
	tabs: string[];
}

export interface ReleasesPrefs {
	days: 7 | 14 | 30 | 90;
	kinds: "all" | "albums" | "singles";
	/** Check once a day in the background (only for accounts that have opened New releases). */
	background: boolean;
}

/** The whole layout, every part checked (`sanitizeLayout` in pageOptions.ts). */
export interface Layout {
	/** The Overview, in reading order. */
	overview: WidgetInstance[];
	sections: Partial<Record<SectionsPage, SectionPrefs>>;
	songs: SongListOptions;
	cards: Partial<Record<CardsPage, CardOptions>>;
	nav: NavPrefs;
	releases: ReleasesPrefs;
	start: StartPage;
}

/** The store: the Overview's widgets, checked; the other parts as stored (a plain object, or nothing), checked as they're read. */
export type LayoutState = Pick<Layout, "overview"> & {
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

/** Today's Overview, as it always was (Top tracks and Top artists over 4 weeks, 6 rows: their defaults). */
export const DEFAULT_OVERVIEW: readonly WidgetInstance[] = [
	widget("now-playing"),
	widget("key-stats"),
	widget("top-tracks", "half"),
	widget("recent", "half"),
	widget("top-artists"),
	widget("listening-clock"),
];
/** A copy of the default Overview, to keep. */
export const defaultOverview = (): WidgetInstance[] => DEFAULT_OVERVIEW.map((w) => ({ ...w }));

const ID = /^[a-z0-9-]{1,24}$/;
type Raw = Record<string, unknown>;
/** `v` if it's a plain object; otherwise nothing. */
export const record = (v: unknown): Raw | undefined =>
	v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : undefined;

/** The most a part of the layout may take as stored, in characters of JSON: far more than Statsify writes. */
const MAX_PART = 20_000;
/** How deep a part of the layout may nest: Statsify's go four levels at most. */
const MAX_DEPTH = 16;

/** Whether `v` nests no deeper than `max` arrays and objects, found without recursion. */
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
 * A value kept as stored, for what reads it to check (and a newer version's parts, for that
 * version): only if it writes back as JSON within `max` characters. Storage can hold anything:
 * nested deeper than JSON.stringify goes, it would make every later change of the layout throw;
 * huge, it would be written again with each. A "__proto__" key in an object is dropped: kept,
 * it would become the object's prototype the next time it's copied, its parts read as the
 * layout's own.
 */
function asStored<T>(v: T, max: number): T | undefined {
	// Deep nesting is checked by depth, not only by whether it writes back: newer JavaScript engines
	// write back far deeper than they can then copy or walk (V8 in Node 26 and current Chromium).
	if (!shallow(v, MAX_DEPTH)) return undefined;
	try {
		const json = JSON.stringify(v);
		if (json === undefined || json.length > max) return undefined;
	} catch {
		return undefined;
	}
	const r = record(v);
	return r && Object.hasOwn(r, "__proto__")
		? (Object.fromEntries(Object.entries(r).filter(([k]) => k !== "__proto__")) as T)
		: v;
}

type WidgetOption = "range" | "rows" | "playlist";
/** The options each type takes. */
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
const ITEM_ID = /^[A-Za-z0-9]{1,64}$/;

/** Whether a widget of this type takes this option (Range, Rows, or a playlist). */
export const widgetTakes = (type: WidgetType, option: WidgetOption): boolean =>
	WIDGET_OPTIONS[type]?.includes(option) ?? false;

/** The widget's options that its type takes and that are well formed; one missing means the widget's default. */
export function widgetOptions({ type, options: o }: Pick<WidgetInstance, "type" | "options">): WidgetOptions {
	const out: WidgetOptions = {};
	if (widgetTakes(type, "range") && RANGES.includes(o.range as TimeRange)) out.range = o.range as TimeRange;
	if (widgetTakes(type, "rows") && (o.rows === 6 || o.rows === 10)) out.rows = o.rows;
	if (widgetTakes(type, "playlist") && typeof o.playlistId === "string" && ITEM_ID.test(o.playlistId)) {
		out.playlistId = o.playlistId;
		if (typeof o.playlistName === "string" && o.playlistName) out.playlistName = o.playlistName.slice(0, 300);
	}
	return out;
}

/**
 * The Overview's widgets: known types with well-formed ids, no id twice, a type twice only if it
 * may be, at most 16, with only the options their type takes (`widgetOptions`). Not a list: the
 * default. A list where nothing could be used (it held only junk) gets the default too; an empty
 * one stays empty, as someone chose.
 */
export function sanitizeOverview(raw: unknown): WidgetInstance[] {
	if (!Array.isArray(raw)) return defaultOverview();
	const out: WidgetInstance[] = [];
	for (const item of raw.slice(0, 64)) {
		const { id, type, width, options } = record(item) ?? {};
		if (
			out.length < MAX_WIDGETS &&
			typeof id === "string" &&
			ID.test(id) &&
			WIDGET_TYPES.includes(type as WidgetType) &&
			!out.some((w) => w.id === id || (w.type === type && !REPEATABLE_WIDGETS.includes(w.type)))
		)
			out.push({
				id,
				type: type as WidgetType,
				width: width === "half" ? "half" : "full",
				options: widgetOptions({ type: type as WidgetType, options: record(options) ?? {} }),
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
		// Only the Overview is checked here; every other part is checked by what reads it, and kept
		// as stored if it can be written back (`asStored`).
		merge: (persisted) => {
			const stored = record(persisted) ?? {};
			const parts: Raw = {};
			for (const [key, value] of Object.entries(stored)) {
				const kept = key === "__proto__" || key === "overview" ? undefined : asStored(value, MAX_PART);
				if (kept !== undefined) parts[key] = kept;
			}
			// Nothing kept from memory: a part storage no longer has was put back to its default in another tab.
			return { ...parts, overview: sanitizeOverview(stored.overview) };
		},
	}),
);
followOtherTabs(useLayout);

/** Change part of the layout; every change is saved as it happens. */
export function setLayout(patch: Partial<LayoutState>): void {
	useLayout.setState(patch);
}

/** The Overview's widgets in reading order, for the page to render (`overviewRows` pairs the half-width ones). */
export const useOverviewWidgets = (): WidgetInstance[] => useLayout((s) => s.overview);
export const setOverviewWidgets = (overview: WidgetInstance[]): void =>
	setLayout({ overview: sanitizeOverview(overview) });

/** Change one widget's options, keeping its others. */
export const setWidgetOptions = (id: string, patch: WidgetOptions): void =>
	setOverviewWidgets(
		useLayout.getState().overview.map((w) => (w.id === id ? { ...w, options: { ...w.options, ...patch } } : w)),
	);

/**
 * Rows of the Overview: half-width widgets pair up in order, and one without a partner spans its
 * row. Never `grid-auto-flow: dense` or CSS `order`, so what is read first is what is seen first.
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

const NAV_PATHS = NAV.map((n) => n.to);
const list = (v: unknown): string[] => (Array.isArray(v) ? v : []);

/**
 * The sidebar's order and hidden pages, and the phone's tabs, read safely as stored: the sidebar
 * (`arrangeNav`) only compares what it holds with its own paths, and tabs are four different pages
 * of the sidebar's or the default four. Settings › Layout checks and writes them (`setNavPrefs`).
 */
export function useNavPrefs(): NavPrefs {
	const nav = record(useLayout((s) => s.nav));
	const tabs = list(nav?.tabs);
	return {
		order: list(nav?.order),
		hidden: list(nav?.hidden),
		tabs:
			tabs.length === 4 && new Set(tabs).size === 4 && tabs.every((p) => NAV_PATHS.includes(p)) ? tabs : MOBILE_TABS,
	};
}
