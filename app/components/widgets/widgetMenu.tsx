/**
 * Each widget's name and its own choices in customise mode, for the Overview's editor. In the
 * customise code: what they need from the page's side comes as `host` (registry.ts).
 */
import { ListMusic } from "lucide-react";
import { create } from "zustand";
import { announce } from "../../lib/notify";
import { setOverviewWidgets, useLayout, type WidgetInstance } from "../../settings/layout";
import { TIME_RANGES } from "../../spotify/types";
import type { MenuItem } from "../ui/Menu";
import { CATALOG } from "./catalog";
import type { WidgetHost } from "./registry";

const ROWS = [6, 10] as const;

/** What a widget is called on its frame and in messages: a playlist's name, or its type's with any period but the default. */
export function widgetLabel(widget: WidgetInstance, host: WidgetHost): string {
	const { range, playlistName } = host.options(widget);
	if (playlistName) return playlistName;
	const title = host.widgets[widget.type].title;
	const period = range && range !== "short_term" ? TIME_RANGES.find((r) => r.value === range)?.short : undefined;
	return period ? `${title} · ${period}` : title;
}

/** The widget whose playlist is being chosen from its menu, if any. */
export const useChoosing = create<{ id: string | null }>()(() => ({ id: null }));

/** A widget's own choices, between its moves and Remove: Width, Rows, Range and its playlist, as its type takes them. */
export function widgetMenu(widget: WidgetInstance, host: WidgetHost): MenuItem[] {
	const { id, type, width } = widget;
	const options = host.options(widget);
	const name = widgetLabel(widget, host);
	const items: MenuItem[] = [];
	if (CATALOG[type].widths.length > 1)
		for (const w of ["full", "half"] as const)
			items.push({
				label: w === "full" ? "Full width" : "Half width",
				kind: "radio",
				group: "Width",
				checked: width === w,
				onSelect: () => {
					setOverviewWidgets(useLayout.getState().overview.map((x) => (x.id === id ? { ...x, width: w } : x)));
					announce(`${name}: ${w} width`);
				},
			});
	if (host.takes(type, "rows"))
		for (const rows of ROWS)
			items.push({
				label: `${rows} rows`,
				kind: "radio",
				group: "Rows",
				checked: (options.rows ?? 6) === rows,
				onSelect: () => {
					host.setOptions(id, { rows });
					announce(`${name}: ${rows} rows`);
				},
			});
	if (host.takes(type, "range"))
		for (const range of TIME_RANGES)
			items.push({
				label: range.label,
				kind: "radio",
				group: "Range",
				checked: (options.range ?? "short_term") === range.value,
				onSelect: () => {
					host.setOptions(id, { range: range.value });
					announce(`${host.widgets[type].title}: ${range.label.toLowerCase()}`);
				},
			});
	if (host.takes(type, "playlist"))
		items.push({
			label: options.playlistId ? "Choose another playlist…" : "Choose a playlist…",
			icon: <ListMusic />,
			onSelect: () => useChoosing.setState({ id }),
		});
	return items;
}
