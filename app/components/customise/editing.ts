/** Helpers for customise mode's editors (in its chunk, not at start-up). */
import { useLayout, type WidgetInstance, type WidgetType } from "../../settings/layout";
import { widgetOptions } from "../../settings/widgetOptions";
import { endCustomise, useCustomise, type CustomisePage, type LayoutPart } from "./customiseStore";

/** How the bar names the page ("Customising Overview"). */
export const CUSTOMISE_NAMES: Record<CustomisePage, string> = {
	overview: "Overview",
	insights: "Insights",
	"now-playing": "Now playing",
	artist: "artist pages",
};

/** The part of the layout `page` has now, to put back later with `useLayout.setState`. */
export function takePart(page: CustomisePage): LayoutPart {
	const { overview, sections } = useLayout.getState();
	return page === "overview" ? { overview } : { sections };
}

/** Customise mode begins on `page` (at `path`), noting its layout for Cancel. */
export function begin(page: CustomisePage, path: string): void {
	useCustomise.setState({ page, path, before: takePart(page) });
}

/** Leave customise mode: Done keeps the changes, Cancel puts back the layout from when it began. */
export function leave(cancel: boolean): void {
	const { before } = useCustomise.getState();
	if (cancel && before) useLayout.setState(before);
	endCustomise();
}

/** What each widget is called in customise mode. */
export const WIDGET_LABELS: Record<WidgetType, string> = {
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

export const widgetLabel = (w: WidgetInstance | undefined): string =>
	w ? (w.type === "playlist" && widgetOptions(w).playlistName) || WIDGET_LABELS[w.type] : "widget";

/** The item in customise mode with this key (matched by value: a key from storage could break a selector). */
const itemFor = (key: string) =>
	Array.from(document.querySelectorAll<HTMLElement>("[data-reorder-key]")).find((el) => el.dataset.reorderKey === key);

/** Once the page has drawn it, put focus on an item's menu button. */
export function focusItem(key: string): void {
	requestAnimationFrame(() => itemFor(key)?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus());
}

/**
 * After an item left the list (removed or hidden), focus the one that took its place, or the one
 * before it at the end, or the customise bar's heading once none are left, rather than losing focus.
 */
export function focusAfter(list: HTMLElement | null, index: number): void {
	requestAnimationFrame(() => {
		// The list itself goes once its last item has (an emptied page): its old children don't count.
		const items = list?.isConnected ? (Array.from(list.children) as HTMLElement[]) : [];
		const next = items[Math.min(index, items.length - 1)]?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
		(next ?? document.querySelector<HTMLElement>("[data-customise-bar] h2"))?.focus();
	});
}

/**
 * `full` with `key` moved to position `to` among the `shown` ones (in `full`'s order); the others
 * (hidden, or not on this page) keep their places around them.
 */
export function moveAmong(full: readonly string[], shown: readonly string[], key: string, to: number): string[] {
	const rest = shown.filter((k) => k !== key);
	const out = full.filter((k) => k !== key);
	const at =
		to < rest.length ? out.indexOf(rest[to]) : rest.length ? out.indexOf(rest[rest.length - 1]) + 1 : out.length;
	out.splice(at, 0, key);
	return out;
}
