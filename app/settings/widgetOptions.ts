/**
 * A widget's options (`WidgetInstance.options`, kept as stored): only those its type takes, of the
 * right kind. Read them through `widgetOptions`, never straight from the widget.
 */
import { setOverviewWidgets, useLayout, type WidgetInstance, type WidgetOptions, type WidgetType } from "./layout";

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
const RANGES = ["short_term", "medium_term", "long_term"];
const ITEM_ID = /^[A-Za-z0-9]{1,64}$/;

/** Whether a widget of this type takes this option (Range, Rows, or a playlist). */
export const widgetTakes = (type: WidgetType, option: WidgetOption): boolean =>
	WIDGET_OPTIONS[type]?.includes(option) ?? false;

/** The widget's options that its type takes and that are well formed; one missing means the widget's default. */
export function widgetOptions({ type, options: o }: Pick<WidgetInstance, "type" | "options">): WidgetOptions {
	const out: WidgetOptions = {};
	if (widgetTakes(type, "range") && RANGES.includes(o.range as string)) out.range = o.range as WidgetOptions["range"];
	if (widgetTakes(type, "rows") && (o.rows === 6 || o.rows === 10)) out.rows = o.rows;
	if (widgetTakes(type, "playlist") && typeof o.playlistId === "string" && ITEM_ID.test(o.playlistId)) {
		out.playlistId = o.playlistId;
		if (typeof o.playlistName === "string" && o.playlistName && o.playlistName.length <= 300)
			out.playlistName = o.playlistName;
	}
	return out;
}

/** Change one widget's options (checked; others of the widget kept). */
export function setWidgetOptions(id: string, patch: WidgetOptions): void {
	setOverviewWidgets(
		useLayout
			.getState()
			.overview.map((w) =>
				w.id === id ? { ...w, options: widgetOptions({ type: w.type, options: { ...w.options, ...patch } }) } : w,
			),
	);
}
