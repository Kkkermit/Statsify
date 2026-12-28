import { Check, Folder as FolderIcon, FolderPlus, Pin, PinOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { MAX_FOLDERS, NO_ACCOUNT, useShelf, type Folder } from "../../library/shelf";
import { usePinToggle } from "../../library/usePinToggle";
import { announce, toast } from "../../lib/notify";
import type { Playlist } from "../../spotify/types";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Menu, type MenuItem } from "../ui/Menu";

type PlaylistLike = Pick<Playlist, "id" | "name" | "images">;

function FolderNameForm({ initial, submitLabel, onSubmit }: { initial?: string; submitLabel: string; onSubmit: (name: string) => void }) {
	const [name, setName] = useState(initial ?? "");
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (name.trim()) onSubmit(name);
	};
	return (
		<form onSubmit={submit} className="flex gap-2">
			<label className="min-w-0 flex-1">
				<span className="sr-only">Folder name</span>
				<input
					// autoFocus as it appears in an open dialog, data-autofocus as a dialog opens on it.
					autoFocus
					data-autofocus
					// Typing replaces the name being changed.
					onFocus={(e) => e.currentTarget.select()}
					value={name}
					maxLength={60}
					onChange={(e) => setName(e.target.value)}
					placeholder="Folder name"
					className="h-10 w-full rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg placeholder:text-subtle focus:border-fg focus:outline-none"
				/>
			</label>
			<Button type="submit" disabled={!name.trim()}>
				{submitLabel}
			</Button>
		</form>
	);
}

/** Makes a folder, or says why it can't. */
function useCreateFolder() {
	const { account, createFolder } = useShelf();
	return (...folder: Parameters<typeof createFolder>) => {
		const created = createFolder(...folder);
		if (!created) {
			const full = `You have ${MAX_FOLDERS} folders, the most Statsify keeps. Delete one to make room.`;
			toast("Couldn't create the folder", { description: account ? full : NO_ACCOUNT, tone: "error" });
		}
		return created;
	};
}

/** Creates a folder, or renames the one given. */
export function FolderNameDialog({ open, onClose, folder }: { open: boolean; onClose: () => void; folder?: Folder }) {
	const shelf = useShelf();
	const createFolder = useCreateFolder();
	return (
		<Dialog open={open} onClose={onClose} title={folder ? "Rename folder" : "New folder"} description={folder ? undefined : "Group playlists your way. Folders live in Statsify, on this device."}>
			{open ? (
				<FolderNameForm
					initial={folder?.name}
					submitLabel={folder ? "Rename" : "Create"}
					onSubmit={(name) => {
						if (folder) {
							shelf.renameFolder(folder.id, name);
							announce(`Renamed to ${name.trim()}`);
						} else {
							const created = createFolder(name);
							if (!created) return;
							toast(`Created ${created.name}`, { tone: "success" });
						}
						onClose();
					}}
				/>
			) : null}
		</Dialog>
	);
}

export function AddToFolderDialog({ playlist, open, onClose }: { playlist: PlaylistLike | null; open: boolean; onClose: () => void }) {
	const shelf = useShelf();
	const createFolder = useCreateFolder();
	const [creating, setCreating] = useState(false);
	/** The form took focus with it: the button to make another gets it. */
	const [created, setCreated] = useState(false);
	if (!playlist) return null;
	const close = () => {
		setCreating(false);
		setCreated(false);
		onClose();
	};
	return (
		<Dialog open={open} onClose={close} title="Add to folder" description={playlist.name}>
			{shelf.folders.length ? (
				<ul aria-label="Folders" className="-mx-2 mb-4 max-h-72 space-y-0.5 overflow-y-auto">
					{shelf.folders.map((f) => {
						const inside = f.playlists.includes(playlist.id);
						return (
							<li key={f.id}>
								<button
									type="button"
									role="checkbox"
									aria-checked={inside}
									onClick={() => {
										shelf.setInFolder(f.id, playlist, !inside);
										announce(inside ? `Removed from ${f.name}` : `Added to ${f.name}`);
									}}
									className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2"
								>
									<FolderIcon aria-hidden className="size-4 shrink-0 text-muted" />
									<span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
									<span className="text-xs text-subtle tabular-nums">{f.playlists.length}</span>
									<span aria-hidden className={inside ? "grid size-5 place-items-center rounded-md bg-accent text-accent-ink" : "size-5 rounded-md border-2 border-line-strong"}>
										{inside ? <Check className="size-3.5" /> : null}
									</span>
								</button>
							</li>
						);
					})}
				</ul>
			) : (
				<p className="mb-4 text-sm text-muted">No folders yet. Make the first one:</p>
			)}
			{creating || !shelf.folders.length ? (
				<FolderNameForm
					submitLabel="Create"
					onSubmit={(name) => {
						const folder = createFolder(name, [playlist]);
						if (!folder) return;
						toast(`Added to ${folder.name}`, { tone: "success" });
						setCreating(false);
						setCreated(true);
					}}
				/>
			) : (
				<Button variant="outline" size="sm" icon={<FolderPlus aria-hidden className="size-4" />} onClick={() => setCreating(true)} autoFocus={created}>
					New folder
				</Button>
			)}
		</Dialog>
	);
}

export function PlaylistCardMenu({
	playlist,
	folder,
	onAddToFolder,
	inRow,
}: {
	playlist: PlaylistLike;
	folder?: Folder;
	onAddToFolder: () => void;
	/** In a list's row rather than over the artwork. */
	inRow?: boolean;
}) {
	const shelf = useShelf();
	const togglePin = usePinToggle();
	const pinned = shelf.isPinned({ kind: "playlist", id: playlist.id });
	const items: MenuItem[] = [
		{ label: pinned ? "Unpin from sidebar" : "Pin to sidebar", icon: pinned ? <PinOff /> : <Pin />, onSelect: () => togglePin({ kind: "playlist", playlist }) },
		{ label: "Add to folder…", icon: <FolderPlus />, onSelect: onAddToFolder },
		...(folder ? [{ label: `Remove from ${folder.name}`, icon: <FolderIcon />, onSelect: () => shelf.setInFolder(folder.id, playlist, false) }] : []),
	];
	// Over the artwork it's dark in every theme: the menu's own hover would hide the white icon on Light.
	return (
		<Menu
			plain={!inRow}
			label={`More for ${playlist.name}`}
			items={items}
			className={inRow ? undefined : "inline-grid size-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/75 aria-expanded:bg-black/75"}
		/>
	);
}
