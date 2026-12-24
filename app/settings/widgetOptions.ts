/**
 * A widget's options (`WidgetInstance.options`): only those its type takes, of the right kind.
 * `widgetOptions` lives with the store (layout.ts), which checks them as it loads; read them
 * through it all the same, never straight from the widget.
 */
import { setOverviewWidgets, useLayout, widgetOptions, type WidgetOptions } from "./layout";

export { widgetOptions, widgetTakes } from "./layout";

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
