import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { asRecord } from "../lib/validate";

const PLAYLIST_SORTS = ["position", "title", "artist", "album", "added", "duration"] as const;
export type PlaylistSort = (typeof PLAYLIST_SORTS)[number];

interface Prefs {
	sort: PlaylistSort;
	desc: boolean;
}

/** Playlists whose choice is kept; the oldest is forgotten first. */
const MAX = 300;

interface Store {
	byId: Record<string, Prefs & { at: number }>;
	set: (id: string, prefs: Prefs) => void;
}

/** The sort order picked for each playlist. */
const usePlaylistPrefs = create<Store>()(
	persist(
		(set) => ({
			byId: {},
			set: (id, prefs) =>
				set((s) => {
					const byId = { ...s.byId, [id]: { ...prefs, at: Date.now() } };
					const ids = Object.keys(byId);
					if (ids.length > MAX) ids.sort((a, b) => byId[a].at - byId[b].at).slice(0, ids.length - MAX).forEach((k) => delete byId[k]);
					return { byId };
				}),
		}),
		{
			name: "ss.playlist-sort",
			version: 1,
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: (s) => ({ byId: s.byId }),
			merge: (persisted, current) => {
				const byId: Store["byId"] = {};
				for (const [id, raw] of Object.entries(asRecord(asRecord(persisted)?.byId) ?? {})) {
					const { sort, desc, at } = asRecord(raw) ?? {};
					// Assigned, "__proto__" would replace the object's prototype rather than add a playlist.
					if (id === "__proto__" || !PLAYLIST_SORTS.includes(sort as PlaylistSort) || typeof desc !== "boolean") continue;
					byId[id] = { sort: sort as PlaylistSort, desc, at: Number(at) || 0 };
				}
				return { ...current, byId };
			},
		},
	),
);
followOtherTabs(usePlaylistPrefs);

export function usePlaylistSort(id: string | undefined): { sort: PlaylistSort; desc: boolean; setSort: (sort: PlaylistSort) => void; setDesc: (desc: boolean) => void } {
	const prefs = usePlaylistPrefs((s) => (id ? s.byId[id] : undefined));
	const save = usePlaylistPrefs((s) => s.set);
	const sort = prefs?.sort ?? "position";
	const desc = prefs?.desc ?? false;
	return {
		sort,
		desc,
		setSort: (next) => {
			if (id) save(id, { sort: next, desc });
		},
		setDesc: (next) => {
			if (id) save(id, { sort, desc: next });
		},
	};
}
