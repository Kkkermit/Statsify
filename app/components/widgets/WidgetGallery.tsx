import { ArrowLeft } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { announce } from "../../lib/notify";
import {
	MAX_WIDGETS,
	setOverviewWidgets,
	useLayout,
	useOverviewWidgets,
	type WidgetOptions,
	type WidgetType,
} from "../../settings/layout";
import type { Playlist } from "../../spotify/types";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Notice } from "../ui/Feedback";
import { addableTypes, freshOptions, newWidgetId } from "./adding";
import { ROW, ROW_BUTTON } from "./rows";
import { CATALOG } from "./catalog";
import { PlaylistPicker } from "./PlaylistPicker";
import type { WidgetHost } from "./registry";

function GalleryItem({
	type,
	title,
	onPick,
	present,
}: {
	type: WidgetType;
	title: string;
	onPick: () => void;
	present: boolean;
}) {
	const about = useId();
	const { description, source, icon: Icon } = CATALOG[type];
	return (
		<li className={ROW}>
			<span
				aria-hidden
				className="grid size-10 shrink-0 place-items-center self-start rounded-lg bg-accent-soft text-accent-text"
			>
				<Icon className="size-5" />
			</span>
			<div className="min-w-0 flex-1">
				<button type="button" onClick={onPick} data-widget-type={type} aria-describedby={about} className={ROW_BUTTON}>
					{title}
				</button>
				<p id={about} className="text-sm text-muted">
					{description}{" "}
					<span className="text-subtle">
						{source}
						{present ? " · On your Overview: add another" : ""}
					</span>
				</p>
			</div>
		</li>
	);
}

/**
 * "Add widget": a dialog listing what can still go on the Overview, each with what it shows and
 * where its data comes from. A widget goes at the end of the page (Playlist asks which playlist
 * first); `onAdded` gets its id, for focus to move to it.
 */
export function WidgetGallery({
	host,
	open,
	onClose,
	onAdded,
}: {
	host: WidgetHost;
	open: boolean;
	onClose: () => void;
	onAdded: (id: string) => void;
}) {
	return (
		<Dialog
			open={open}
			onClose={onClose}
			title="Add widget"
			description="It goes at the end of the page; move it from its options menu."
		>
			{/* Mounted afresh on every opening, so it starts on the list. */}
			{open ? <Gallery host={host} onClose={onClose} onAdded={onAdded} /> : null}
		</Dialog>
	);
}

function Gallery({ host, onClose, onAdded }: { host: WidgetHost; onClose: () => void; onAdded: (id: string) => void }) {
	const widgets = useOverviewWidgets();
	const [choosing, setChoosing] = useState(false);
	const stepRef = useRef<HTMLDivElement>(null);
	// The button pressed goes as the view changes: focus moves to what took its place (the
	// playlists' heading, or Playlist again on the way back), not to the dialog as a whole.
	const changed = useRef(false);
	useEffect(() => {
		if (!changed.current) return;
		const step = stepRef.current;
		if (choosing) step?.querySelector<HTMLElement>("h3")?.focus();
		else
			Array.from(step?.querySelectorAll<HTMLElement>("[data-widget-type]") ?? [])
				.find((el) => el.dataset.widgetType === "playlist")
				?.focus();
	}, [choosing]);
	const choose = (next: boolean) => {
		changed.current = true;
		setChoosing(next);
	};

	const add = (type: WidgetType, options: WidgetOptions = {}) => {
		const now = useLayout.getState().overview;
		if (now.length >= MAX_WIDGETS) return;
		const id = newWidgetId(type, now);
		setOverviewWidgets([
			...now,
			{ id, type, width: CATALOG[type].widths[0], options: { ...freshOptions(type, now, host), ...options } },
		]);
		onClose();
		announce(`Added ${options.playlistName ?? host.widgets[type].title} at the end of the page`);
		onAdded(id);
	};

	if (widgets.length >= MAX_WIDGETS)
		return (
			<Notice>The Overview holds up to {MAX_WIDGETS} widgets. Remove one from its options menu to add another.</Notice>
		);
	if (choosing)
		return (
			<div ref={stepRef}>
				<div className="mb-3 flex flex-wrap items-center gap-2">
					<Button
						variant="ghost"
						size="sm"
						icon={<ArrowLeft aria-hidden className="size-4" />}
						onClick={() => choose(false)}
					>
						All widgets
					</Button>
					<h3 tabIndex={-1} className="font-semibold outline-none">
						Choose a playlist
					</h3>
				</div>
				<PlaylistPicker
					onChoose={(p: Playlist) => add("playlist", { playlistId: p.id, playlistName: p.name.slice(0, 300) })}
				/>
			</div>
		);
	return (
		<div ref={stepRef}>
			<ul aria-label="Widgets you can add" className="-mx-2 max-h-[min(28rem,60dvh)] space-y-0.5 overflow-y-auto p-0.5">
				{addableTypes(widgets).map((type) => (
					<GalleryItem
						key={type}
						type={type}
						title={host.widgets[type].title}
						present={widgets.some((w) => w.type === type)}
						onPick={() => (type === "playlist" ? choose(true) : add(type))}
					/>
				))}
			</ul>
		</div>
	);
}
