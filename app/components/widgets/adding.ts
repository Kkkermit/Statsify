import {
	RANGES,
	REPEATABLE_WIDGETS,
	WIDGET_TYPES,
	widgetOptions,
	widgetTakes,
	type WidgetInstance,
	type WidgetOptions,
	type WidgetType,
} from "../../settings/layout";

/** The type for the first of it, as on the default Overview, then type-2, type-3... Saved layouts keep it. */
export function newWidgetId(type: WidgetType, widgets: readonly Pick<WidgetInstance, "id">[]): string {
	if (!widgets.some((w) => w.id === type)) return type;
	for (let n = 2; ; n++) if (!widgets.some((w) => w.id === `${type}-${n}`)) return `${type}-${n}`;
}

/** A second list of the same kind starts on a period the page doesn't show yet. */
export function freshOptions(type: WidgetType, widgets: readonly WidgetInstance[]): WidgetOptions {
	if (!widgetTakes(type, "range")) return {};
	const used = widgets.filter((w) => w.type === type).map((w) => widgetOptions(w).range ?? "short_term");
	const range = RANGES.find((r) => !used.includes(r));
	return range && range !== "short_term" ? { range } : {};
}

export const addableTypes = (widgets: readonly Pick<WidgetInstance, "type">[]): WidgetType[] =>
	WIDGET_TYPES.filter((t) => REPEATABLE_WIDGETS.includes(t) || !widgets.some((w) => w.type === t));
