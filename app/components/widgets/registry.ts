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
	/** Checked. One missing means the widget's default: 4 weeks, 6 rows. */
	options: WidgetOptions;
	/** Today, moving on at midnight. */
	day: number;
}

/** Those of the default Overview, which come with the page. */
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

/** Stays failed until `retryExtraWidgets`: widgets read it with `use()`, which would fetch it again on every render. */
export function loadExtraWidgets(): Promise<Extras> {
	if (!extras) {
		failed = false;
		extras = import("./extraWidgets");
		extras.catch(() => (failed = true));
	}
	return extras;
}

export function retryExtraWidgets(): void {
	if (failed) extras = null;
}
