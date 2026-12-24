/**
 * How each widget is drawn. What the gallery says about it and the widths it takes are in
 * `catalog.ts`, with customise mode's code; its name and the options it takes, in settings/layout.ts.
 */
import type { ComponentType } from "react";
import type { WidgetInstance, WidgetOptions, WidgetType } from "../../settings/layout";
import type { EXTRA_WIDGETS } from "./extraWidgets";
import { KeyStatsWidget } from "./KeyStatsWidget";
import { ListeningClockWidget } from "./ListeningClockWidget";
import { NowPlayingWidget } from "./NowPlayingWidget";
import { RecentWidget } from "./RecentWidget";
import { TopArtistsWidget } from "./TopArtistsWidget";
import { TopTracksWidget } from "./TopTracksWidget";

export interface WidgetProps {
	widget: WidgetInstance;
	/** Its options, checked (`widgetOptions`); one missing means the widget's default (4 weeks, 6 rows). */
	options: WidgetOptions;
	/** Today, moving on at midnight: for figures whose window follows the date ("last 30 days"). */
	day: number;
}

/** The six of the default Overview; the others are in extraWidgets.ts. */
export const DEFAULT_WIDGETS: Partial<Record<WidgetType, ComponentType<WidgetProps>>> = {
	"now-playing": NowPlayingWidget,
	"key-stats": KeyStatsWidget,
	"top-tracks": TopTracksWidget,
	recent: RecentWidget,
	"top-artists": TopArtistsWidget,
	"listening-clock": ListeningClockWidget,
};

type Extras = { EXTRA_WIDGETS: typeof EXTRA_WIDGETS };
let extras: Promise<Extras> | null = null;
let failed = false;

/**
 * The widgets that aren't on the default Overview: one file, fetched the first time the page holds
 * one. A failed fetch stays failed until a widget's Try again (`retryExtraWidgets`): widgets read
 * it with `use()`, which would otherwise fetch again on every render.
 */
export function loadExtraWidgets(): Promise<Extras> {
	if (!extras) {
		failed = false;
		extras = import("./extraWidgets");
		extras.catch(() => (failed = true));
	}
	return extras;
}

/** After a failed fetch of the extra widgets, the next render fetches them again. */
export function retryExtraWidgets(): void {
	if (failed) extras = null;
}
