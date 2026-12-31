/**
 * The user's own playlist folders and sidebar pins, kept on this device for each account: Spotify's Web
 * API doesn't give the folders made in the Spotify app.
 */
import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { useAuth } from "../spotify/auth";
import { randomString } from "../spotify/pkce";
import { useAccountId } from "../spotify/queries";
import type { Playlist } from "../spotify/types";

export const MAX_PINS = 4;
export const MAX_FOLDERS = 50;
const MAX_NAME = 60;
const ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

export interface PinRef {
	kind: "playlist" | "folder";
	id: string;
}

export interface Folder {
	id: string;
	name: string;
	/** Playlist ids, in the order they were added. */
	playlists: string[];
}

/** Lets the sidebar show a pinned playlist without loading the whole library. */
export interface PlaylistLabel {
	name: string;
	image?: string;
}

export type PlaylistLike = Pick<Playlist, "id" | "name" | "images">;

export interface Shelf {
	pins: PinRef[];
	folders: Folder[];
	labels: Record<string, PlaylistLabel>;
}

const EMPTY: Shelf = { pins: [], folders: [], labels: {} };

type PinResult = "pinned" | "unpinned" | "full";

/** Why nothing can be pinned or put in a folder while `useShelf().account` is null. */
export const NO_ACCOUNT = "Spotify hasn't said which account you're signed in to. Try again in a moment.";

interface Store {
	byAccount: Record<string, Shelf>;
	togglePin: (account: string, pin: PinRef, label?: PlaylistLabel) => PinResult;
	movePinTo: (account: string, pin: PinRef, index: number) => void;
	createFolder: (account: string, name: string, playlists?: string[], labels?: Record<string, PlaylistLabel>) => Folder | null;
	renameFolder: (account: string, id: string, name: string) => void;
	deleteFolder: (account: string, id: string) => void;
	setInFolder: (account: string, folderId: string, playlistId: string, inFolder: boolean, label?: PlaylistLabel) => void;
	rememberLabels: (account: string, playlists: PlaylistLike[]) => void;
}

const samePin = (a: PinRef, b: PinRef) => a.kind === b.kind && a.id === b.id;
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

/** With the smallest picture that is still sharp in the sidebar. */
function labelOf(p: Pick<Playlist, "name" | "images">): PlaylistLabel {
	const bySize = [...p.images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
	return { name: p.name, image: bySize.find((i) => (i.width ?? 64) >= 64)?.url ?? p.images[0]?.url };
}

const newId = () => randomString(8, ID_ALPHABET);

/** The well-formed parts of what storage holds. */
export function sanitizeShelf(raw: unknown): Shelf {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const str = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
	const folders: Folder[] = (Array.isArray(r.folders) ? r.folders : [])
		.filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
		.filter((f) => str(f.id, 40) && str(f.name, MAX_NAME))
		.slice(0, MAX_FOLDERS)
		.map((f) => ({ id: f.id as string, name: f.name as string, playlists: [...new Set((Array.isArray(f.playlists) ? f.playlists : []).filter((p): p is string => str(p, 64)))].slice(0, 1000) }));
	const folderIds = new Set(folders.map((f) => f.id));
	const pins: PinRef[] = [];
	for (const p of Array.isArray(r.pins) ? r.pins : []) {
		const pin = p as Partial<PinRef>;
		if (!(pin && (pin.kind === "playlist" || pin.kind === "folder") && str(pin.id, 64))) continue;
		const ref: PinRef = { kind: pin.kind, id: pin.id };
		if (ref.kind === "folder" && !folderIds.has(ref.id)) continue;
		if (!pins.some((x) => samePin(x, ref)) && pins.length < MAX_PINS) pins.push(ref);
	}
	const labels: Record<string, PlaylistLabel> = {};
	if (r.labels && typeof r.labels === "object") {
		for (const [id, l] of Object.entries(r.labels as Record<string, Partial<PlaylistLabel>>).slice(0, 2000)) {
			// Assigned, "__proto__" would replace the object's prototype rather than add a label.
			if (str(id, 64) && id !== "__proto__" && l && str(l.name, 300)) labels[id] = { name: l.name, image: str(l.image, 2000) && /^https:\/\//.test(l.image) ? l.image : undefined };
		}
	}
	return { pins, folders, labels };
}

export const useShelfStore = create<Store>()(
	persist(
		(set, get) => {
			const update = (account: string, fn: (s: Shelf) => Shelf) => set((st) => ({ byAccount: { ...st.byAccount, [account]: fn(st.byAccount[account] ?? EMPTY) } }));
			return {
				byAccount: {},
				togglePin: (account, pin, label) => {
					const shelf = get().byAccount[account] ?? EMPTY;
					if (shelf.pins.some((p) => samePin(p, pin))) {
						update(account, (s) => ({ ...s, pins: s.pins.filter((p) => !samePin(p, pin)) }));
						return "unpinned";
					}
					if (shelf.pins.length >= MAX_PINS) return "full";
					update(account, (s) => ({ ...s, pins: [...s.pins, pin], labels: label && pin.kind === "playlist" ? { ...s.labels, [pin.id]: label } : s.labels }));
					return "pinned";
				},
				movePinTo: (account, pin, index) =>
					update(account, (s) => {
						const from = s.pins.findIndex((p) => samePin(p, pin));
						const to = Math.max(0, Math.min(s.pins.length - 1, Math.round(index)));
						if (from < 0 || from === to) return s;
						const pins = [...s.pins];
						const [moved] = pins.splice(from, 1);
						pins.splice(to, 0, moved);
						return { ...s, pins };
					}),
				createFolder: (account, name, playlists = [], labels = {}) => {
					const clean = cleanName(name);
					const shelf = get().byAccount[account] ?? EMPTY;
					if (!clean || shelf.folders.length >= MAX_FOLDERS) return null;
					const folder: Folder = { id: newId(), name: clean, playlists: [...new Set(playlists)] };
					update(account, (s) => ({ ...s, folders: [...s.folders, folder], labels: { ...s.labels, ...labels } }));
					return folder;
				},
				renameFolder: (account, id, name) => {
					const clean = cleanName(name);
					if (clean) update(account, (s) => ({ ...s, folders: s.folders.map((f) => (f.id === id ? { ...f, name: clean } : f)) }));
				},
				deleteFolder: (account, id) =>
					update(account, (s) => ({ ...s, folders: s.folders.filter((f) => f.id !== id), pins: s.pins.filter((p) => !(p.kind === "folder" && p.id === id)) })),
				setInFolder: (account, folderId, playlistId, inFolder, label) =>
					update(account, (s) => ({
						...s,
						labels: label ? { ...s.labels, [playlistId]: label } : s.labels,
						folders: s.folders.map((f) => (f.id !== folderId ? f : { ...f, playlists: inFolder ? [...new Set([...f.playlists, playlistId])] : f.playlists.filter((p) => p !== playlistId) })),
					})),
				rememberLabels: (account, playlists) => {
					const shelf = get().byAccount[account] ?? EMPTY;
					const wanted = new Set([...shelf.pins.filter((p) => p.kind === "playlist").map((p) => p.id), ...shelf.folders.flatMap((f) => f.playlists)]);
					const changed: Record<string, PlaylistLabel> = {};
					for (const p of playlists) {
						if (!wanted.has(p.id)) continue;
						const next = labelOf(p);
						const prev = shelf.labels[p.id];
						if (!prev || prev.name !== next.name || prev.image !== next.image) changed[p.id] = next;
					}
					if (Object.keys(changed).length) update(account, (s) => ({ ...s, labels: { ...s.labels, ...changed } }));
				},
			};
		},
		{
			name: "ss.playlist-shelf",
			version: 1,
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: (s) => ({ byAccount: s.byAccount }),
			merge: (persisted, current) => {
				const raw = (persisted as { byAccount?: unknown } | undefined)?.byAccount;
				const byAccount: Record<string, Shelf> = {};
				if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) if (k.length <= 64 && k !== "__proto__") byAccount[k] = sanitizeShelf(v);
				return { ...current, byAccount };
			},
		},
	),
);
followOtherTabs(useShelfStore);

/** Which account's shelf to use: the demo's, the signed-in user's, or none yet. */
function useShelfAccount(): string | null {
	const status = useAuth((s) => s.status);
	const account = useAccountId();
	if (status === "demo") return "demo";
	return status === "signed-in" && account ? `user:${account}` : null;
}

/** Changes to `account`'s shelf, which do nothing until there is an account. */
function actionsFor(account: string | null) {
	const store = useShelfStore.getState();
	const forAccount = <R>(action: (account: string) => R, fallback: R): R => (account ? action(account) : fallback);
	return {
		togglePin: (pin: PinRef, playlist?: Pick<Playlist, "name" | "images">) =>
			forAccount<PinResult>((a) => store.togglePin(a, pin, playlist ? labelOf(playlist) : undefined), "full"),
		movePinTo: (pin: PinRef, index: number) => forAccount((a) => store.movePinTo(a, pin, index), undefined),
		createFolder: (name: string, playlists: PlaylistLike[] = []) =>
			forAccount(
				(a) =>
					store.createFolder(
						a,
						name,
						playlists.map((p) => p.id),
						Object.fromEntries(playlists.map((p) => [p.id, labelOf(p)])),
					),
				null,
			),
		renameFolder: (id: string, name: string) => forAccount((a) => store.renameFolder(a, id, name), undefined),
		deleteFolder: (id: string) => forAccount((a) => store.deleteFolder(a, id), undefined),
		setInFolder: (folderId: string, playlist: PlaylistLike, inFolder: boolean) =>
			forAccount((a) => store.setInFolder(a, folderId, playlist.id, inFolder, labelOf(playlist)), undefined),
		rememberLabels: (playlists: PlaylistLike[]) => forAccount((a) => store.rememberLabels(a, playlists), undefined),
	};
}

/** The current account's shelf, and changes to it: the same functions for as long as the account stays. */
export function useShelf() {
	const account = useShelfAccount();
	const shelf = useShelfStore((s) => (account ? s.byAccount[account] : undefined)) ?? EMPTY;
	const actions = useMemo(() => actionsFor(account), [account]);
	return {
		account,
		...shelf,
		isPinned: (pin: PinRef) => shelf.pins.some((p) => samePin(p, pin)),
		foldersWith: (playlistId: string) => shelf.folders.filter((f) => f.playlists.includes(playlistId)),
		...actions,
	};
}
