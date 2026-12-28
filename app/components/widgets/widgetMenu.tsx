import { ListMusic } from "lucide-react";
import { create } from "zustand";
import { announce } from "../../lib/notify";
import {
	setOverviewWidgets,
	setWidgetOptions,
	useLayout,
	WIDGET_TITLES,
	widgetOptions,
	widgetTakes,
	type WidgetInstance,
} from "../../settings/layout";
import { TIME_RANGES } from "../../spotify/types";
import type { MenuItem } from "../ui/Menu";
import { CATALOG } from "./catalog";

const ROWS = [6, 10] as const;

/** What a widget is called on its frame and in messages. */
export function widgetLabel(widget: WidgetInstance): string {
	const { range, playlistName } = widgetOptions(widget);
	if (playlistName) return playlistName;
	const title = WIDGET_TITLES[widget.type];
	const period = range && range !== "short_term" ? TIME_RANGES.find((r) => r.value === range)?.short : undefined;
	return period ? `${title} · ${period}` : title;
}

/** The widget whose playlist is being chosen. */
export const useChoosingPlaylist = create<{ id: string | null }>()(() => ({ id: null }));

/** The choices a widget's type gives it, for its menu. */
export function widgetMenu(widget: WidgetInstance): MenuItem[] {
	const { id, type, width } = widget;
	const options = widgetOptions(widget);
	const name = widgetLabel(widget);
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
	if (widgetTakes(type, "rows"))
		for (const rows of ROWS)
			items.push({
				label: `${rows} rows`,
				kind: "radio",
				group: "Rows",
				checked: (options.rows ?? 6) === rows,
				onSelect: () => {
					setWidgetOptions(id, { rows });
					announce(`${name}: ${rows} rows`);
				},
			});
	if (widgetTakes(type, "range"))
		for (const range of TIME_RANGES)
			items.push({
				label: range.label,
				kind: "radio",
				group: "Range",
				checked: (options.range ?? "short_term") === range.value,
				onSelect: () => {
					setWidgetOptions(id, { range: range.value });
					announce(`${WIDGET_TITLES[type]}: ${range.label.toLowerCase()}`);
				},
			});
	if (widgetTakes(type, "playlist"))
		items.push({
			label: options.playlistId ? "Choose another playlist…" : "Choose a playlist…",
			icon: <ListMusic />,
			onSelect: () => useChoosingPlaylist.setState({ id }),
		});
	return items;
}
