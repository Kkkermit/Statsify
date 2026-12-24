/** Helpers for customise mode's editors (in its chunk, not at start-up). */
import { toast, useToasts } from "../../lib/notify";
import { MAX_WIDGETS, record, REPEATABLE_WIDGETS, useLayout, type WidgetInstance } from "../../settings/layout";
import { newWidgetId } from "../widgets/adding";
import { endCustomise, useCustomise, type CustomisePage } from "./customiseStore";

/** How the bar names the page ("Customising Overview"). */
export const CUSTOMISE_NAMES: Record<CustomisePage, string> = {
	overview: "Overview",
	insights: "Insights",
	"now-playing": "Now playing",
	artist: "artist pages",
};

/**
 * Notes the layout `page` has now, and returns what puts it back: that page's alone, so another
 * page laid out in another tab meanwhile stays as it is.
 */
export function noteLayout(page: CustomisePage): () => void {
	const { overview, sections } = useLayout.getState();
	if (page === "overview") return () => useLayout.setState({ overview });
	return () => {
		const { [page]: _, ...others } = record(useLayout.getState().sections) ?? {};
		const mine = record(sections)?.[page];
		const back = mine === undefined ? others : { ...others, [page]: mine };
		useLayout.setState({ sections: sections || Object.keys(back).length ? back : undefined });
	};
}

/** The toasts offering Undo for changes made since customise mode began. */
let offers: number[] = [];

/** Say what was done, with Undo. */
export function offerUndo(title: string, undo: () => void, description?: string): void {
	offers.push(toast(title, { description, action: { label: "Undo", run: undo } }));
}

/** Customise mode begins on `page` (at `path`), noting its layout for Cancel. */
export function begin(page: CustomisePage, path: string): void {
	offers = [];
	useCustomise.setState({ page, path, putBack: noteLayout(page) });
}

/**
 * Leave customise mode: Done keeps the changes, Cancel puts back the layout from when it began. Its
 * offers of Undo go with the changes: pressed after Cancel, one would bring back what was cancelled.
 */
export function leave(cancel: boolean): void {
	const { putBack } = useCustomise.getState();
	if (cancel && putBack) {
		putBack();
		offers.forEach(useToasts.getState().dismiss);
	}
	endCustomise();
}

/**
 * The Overview with a removed widget back at its place (Undo), or null when the page is full: adding
 * it then would push the last widget off. Added again since, it moves back rather than showing twice:
 * the same one, or any of a type the page holds once. Another of its type under its id leaves it a new one.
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
