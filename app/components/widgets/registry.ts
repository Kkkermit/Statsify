/**
 * The Overview's widgets, as the page needs them: what each is called and how it's drawn. The six
 * of the default Overview come with the page; every other one is in `extraWidgets.ts`, one file
 * fetched only when the page holds one of them.
 *
 * The rest of what there is to know about each type is where it's used, so opening the Overview
 * doesn't wait for it: what the gallery says about it (description, where its data comes from,
 * icon) and the widths it takes in `catalog.ts`, with customise mode; the options it takes in
 * `widgetTakes` (settings/widgetOptions.ts); whether it may be added more than once in
 * `REPEATABLE_WIDGETS` (settings/layout.ts).
 */
import type { ComponentType } from "react";
import type { WidgetInstance, WidgetOptions, WidgetType } from "../../settings/layout";
import { setWidgetOptions, widgetOptions, widgetTakes } from "../../settings/widgetOptions";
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

export interface WidgetDef {
	/** Its name: on its frame in customise mode, in the gallery and in messages. */
	title: string;
	/** How it's drawn, for the default six; the others are in extraWidgets.ts. */
	Component?: ComponentType<WidgetProps>;
}

export const WIDGETS: Record<WidgetType, WidgetDef> = {
	"now-playing": { title: "Now playing", Component: NowPlayingWidget },
	"key-stats": { title: "Key stats", Component: KeyStatsWidget },
	"top-tracks": { title: "Top tracks", Component: TopTracksWidget },
	recent: { title: "Recently played", Component: RecentWidget },
	"top-artists": { title: "Top artists", Component: TopArtistsWidget },
	"listening-clock": { title: "Listening clock", Component: ListeningClockWidget },
	"new-releases": { title: "New releases" },
	pinned: { title: "Pinned" },
	playlist: { title: "Playlist" },
	"this-week": { title: "This week" },
	"on-this-day": { title: "On this day" },
	"top-genres": { title: "Top genres" },
	"top-albums": { title: "Top albums" },
	"quick-links": { title: "Quick links" },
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

/**
 * What the widgets' side of customise mode (the gallery and each widget's menu, in the customise
 * code) uses from the page's: handed to the Overview's editor rather than imported, because a file
 * both the page and the customise code import becomes a file of its own that opening the Overview
 * would wait for.
 */
export interface WidgetHost {
	widgets: Record<WidgetType, WidgetDef>;
	options: typeof widgetOptions;
	takes: typeof widgetTakes;
	setOptions: typeof setWidgetOptions;
}

export const WIDGET_HOST: WidgetHost = {
	widgets: WIDGETS,
	options: widgetOptions,
	takes: widgetTakes,
	setOptions: setWidgetOptions,
};
