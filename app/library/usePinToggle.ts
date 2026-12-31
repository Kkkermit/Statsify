import { useCallback } from "react";
import { announce, toast } from "../lib/notify";
import { MAX_PINS, NO_ACCOUNT, useShelf, type Folder, type PlaylistLike } from "./shelf";

/** Pins or unpins, and says so, or why it can't. */
export function usePinToggle() {
	const { account, togglePin } = useShelf();
	return useCallback((pin: { kind: "playlist"; playlist: PlaylistLike } | { kind: "folder"; folder: Folder }) => {
		const ref = pin.kind === "playlist" ? { kind: "playlist" as const, id: pin.playlist.id } : { kind: "folder" as const, id: pin.folder.id };
		const name = pin.kind === "playlist" ? pin.playlist.name : pin.folder.name;
		if (!account) {
			toast(`Couldn't pin ${name}`, { description: NO_ACCOUNT, tone: "error" });
			return;
		}
		const result = togglePin(ref, pin.kind === "playlist" ? pin.playlist : undefined);
		if (result === "full") toast(`The sidebar holds ${MAX_PINS} pins`, { description: "Unpin one to make room.", tone: "info" });
		else announce(result === "pinned" ? `Pinned ${name} to the sidebar` : `Unpinned ${name}`);
		return result;
	}, [account, togglePin]);
}

