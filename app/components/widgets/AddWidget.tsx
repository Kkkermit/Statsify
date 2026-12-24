import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { announce } from "../../lib/notify";
import { useLayout } from "../../settings/layout";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { PlaylistPicker } from "./PlaylistPicker";
import type { WidgetHost } from "./registry";
import { WidgetGallery } from "./WidgetGallery";
import { useChoosing } from "./widgetMenu";

/** Choosing a Playlist widget's playlist, from its menu. */
function PlaylistChooser({ host }: { host: WidgetHost }) {
	const id = useChoosing((s) => s.id);
	const widget = useLayout((s) => s.overview.find((w) => w.id === id));
	const close = () => useChoosing.setState({ id: null });
	// Left by Back with the chooser open: it mustn't open by itself the next time the page is customised.
	useEffect(() => () => useChoosing.setState({ id: null }), []);
	return (
		<Dialog
			open={Boolean(widget)}
			onClose={close}
			title="Choose a playlist"
			description="The playlist this widget shows."
		>
			{widget ? (
				<PlaylistPicker
					chosen={host.options(widget).playlistId}
					onChoose={(p) => {
						host.setOptions(widget.id, { playlistId: p.id, playlistName: p.name.slice(0, 300) });
						close();
						announce(`The widget shows ${p.name}`);
					}}
				/>
			) : null}
		</Dialog>
	);
}

/**
 * The customise bar's Add widget on the Overview, with its gallery, and the playlist chooser the
 * widgets' menus open. `onAdded` gets the new widget's id, for focus to move to it.
 */
export function AddWidget({ host, onAdded }: { host: WidgetHost; onAdded: (id: string) => void }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button variant="outline" size="sm" icon={<Plus aria-hidden className="size-4" />} onClick={() => setOpen(true)}>
				Add widget
			</Button>
			<WidgetGallery host={host} open={open} onClose={() => setOpen(false)} onAdded={onAdded} />
			<PlaylistChooser host={host} />
		</>
	);
}
