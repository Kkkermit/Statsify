/**
 * The widgets that aren't on the default Overview, in one file: fetched the first time the page
 * holds one of them (`loadExtraWidgets` in registry.ts), never at start-up.
 */
import type { ComponentType } from "react";
import type { WidgetType } from "../../settings/layout";
import { OnThisDayWidget } from "./OnThisDayWidget";
import { NewReleasesWidget } from "./NewReleasesWidget";
import { PinnedWidget } from "./PinnedWidget";
import { PlaylistWidget } from "./PlaylistWidget";
import type { WidgetProps } from "./registry";
import { QuickLinksWidget } from "./QuickLinksWidget";
import { ThisWeekWidget } from "./ThisWeekWidget";
import { TopAlbumsWidget } from "./TopAlbumsWidget";
import { TopGenresWidget } from "./TopGenresWidget";

export const EXTRA_WIDGETS: Partial<Record<WidgetType, ComponentType<WidgetProps>>> = {
	"new-releases": NewReleasesWidget,
	pinned: PinnedWidget,
	playlist: PlaylistWidget,
	"this-week": ThisWeekWidget,
	"on-this-day": OnThisDayWidget,
	"top-genres": TopGenresWidget,
	"top-albums": TopAlbumsWidget,
	"quick-links": QuickLinksWidget,
};
