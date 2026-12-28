import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { announce } from "../../lib/notify";
import { setWidgetOptions, useLayout, widgetOptions } from "../../settings/layout";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { PlaylistPicker } from "./PlaylistPicker";
import { WidgetGallery } from "./WidgetGallery";
import { useChoosingPlaylist } from "./widgetMenu";

/** Choosing a Playlist widget's playlist, from its menu. */
function PlaylistChooser() {
	const id = useChoosingPlaylist((s) => s.id);
	const widget = useLayout((s) => s.overview.find((w) => w.id === id));
	const close = () => useChoosingPlaylist.setState({ id: null });
	// Left by Back with the chooser open, it mustn't open by itself the next time the page is customised.
	useEffect(() => () => useChoosingPlaylist.setState({ id: null }), []);
	return (
		<Dialog
			open={Boolean(widget)}
			onClose={close}
			title="Choose a playlist"
			description="The playlist this widget shows."
		>
			{widget ? (
				<PlaylistPicker
					chosen={widgetOptions(widget).playlistId}
					onChoose={(p) => {
						setWidgetOptions(widget.id, { playlistId: p.id, playlistName: p.name });
						close();
						announce(`The widget shows ${p.name}`);
					}}
				/>
			) : null}
		</Dialog>
	);
}

export function AddWidget({ onAdded }: { onAdded: (id: string) => void }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button variant="outline" size="sm" icon={<Plus aria-hidden className="size-4" />} onClick={() => setOpen(true)}>
				Add widget
			</Button>
			<WidgetGallery open={open} onClose={() => setOpen(false)} onAdded={onAdded} />
			<PlaylistChooser />
		</>
	);
}
