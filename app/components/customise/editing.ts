import { toast, useToasts } from "../../lib/notify";
import { asRecord } from "../../lib/validate";
import { MAX_WIDGETS, REPEATABLE_WIDGETS, useLayout, type WidgetInstance } from "../../settings/layout";
import { newWidgetId } from "../widgets/adding";
import { endCustomise, useCustomise, type CustomisePage } from "./customiseStore";

export const CUSTOMISE_NAMES: Record<CustomisePage, string> = {
	overview: "Overview",
	insights: "Insights",
	"spotify-data": "Spotify data",
	"now-playing": "Now playing",
	artist: "artist pages",
};

/** What puts back the layout `page` has now, leaving other pages' (another tab may be changing them). */
export function noteLayout(page: CustomisePage): () => void {
	const { overview, sections } = useLayout.getState();
	if (page === "overview") return () => useLayout.setState({ overview });
	return () => {
		const { [page]: _, ...others } = asRecord(useLayout.getState().sections) ?? {};
		const mine = asRecord(sections)?.[page];
		const back = mine === undefined ? others : { ...others, [page]: mine };
		useLayout.setState({ sections: sections || Object.keys(back).length ? back : undefined });
	};
}

/** Toasts offering Undo since customise mode began. */
let offers: number[] = [];

export function offerUndo(title: string, undo: () => void, description?: string): void {
	offers.push(toast(title, { description, action: { label: "Undo", run: undo } }));
}

export function begin(page: CustomisePage, path: string): void {
	offers = [];
	useCustomise.setState({ page, path, putBack: noteLayout(page) });
}

/** Cancel also dismisses its offers of Undo: one would bring back what was cancelled. */
export function leave(cancel: boolean): void {
	const { putBack } = useCustomise.getState();
	if (cancel && putBack) {
		putBack();
		offers.forEach(useToasts.getState().dismiss);
	}
	endCustomise();
}

/**
 * The Overview with a removed widget back at its place, or null when the page is full. Added again since, it
 * moves back rather than showing twice; another of its type under its id leaves it a new one.
 */
export function returnWidget(
	now: readonly WidgetInstance[],
	widget: WidgetInstance,
	index: number,
): WidgetInstance[] | null {
	const same = JSON.stringify(widget);
	const rest = now.filter((w) =>
		REPEATABLE_WIDGETS.includes(w.type) ? JSON.stringify(w) !== same : w.type !== widget.type,
	);
	if (rest.length >= MAX_WIDGETS) return null;
	const id = rest.some((w) => w.id === widget.id) ? newWidgetId(widget.type, rest) : widget.id;
	return [...rest.slice(0, index), { ...widget, id }, ...rest.slice(index)];
}

/** Matched by value: a key from storage could break a selector. */
const itemFor = (key: string) =>
	Array.from(document.querySelectorAll<HTMLElement>("[data-reorder-key]")).find((el) => el.dataset.reorderKey === key);

/** Focuses the item's menu button, once the page has drawn it. */
export function focusItem(key: string): void {
	requestAnimationFrame(() => itemFor(key)?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus());
}

/** After an item left the list: focuses the one in its place, or the last, or the bar's heading. */
export function focusAfter(list: HTMLElement | null, index: number): void {
	requestAnimationFrame(() => {
		// An emptied list is gone from the page, but still holds its old children.
		const items = list?.isConnected ? (Array.from(list.children) as HTMLElement[]) : [];
		const next = items[Math.min(index, items.length - 1)]?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
		(next ?? document.querySelector<HTMLElement>("[data-customise-bar] h2"))?.focus();
	});
}

/** `full` with `key` moved to `to` among the `shown` ones; the others keep their places around them. */
export function moveAmong(full: readonly string[], shown: readonly string[], key: string, to: number): string[] {
	const rest = shown.filter((k) => k !== key);
	const out = full.filter((k) => k !== key);
	const at =
		to < rest.length ? out.indexOf(rest[to]) : rest.length ? out.indexOf(rest[rest.length - 1]) + 1 : out.length;
	out.splice(at, 0, key);
	return out;
}
