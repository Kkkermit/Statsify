/** Shared by the sections of Insights' Spotify data tab. */
import { useNavigate } from "react-router";
import type { SavedSong } from "../../accountData/types";
import { findEntity, findTrack } from "../../analytics/entities";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { formatDate } from "../../lib/format";
import { artistIdIn } from "../../media/art";
import { openEntity } from "../history/sheetStore";

/** The classes of a grid of up to four stat tiles, six or eight, with no gap in a row. */
export const tileGrid = (count: number) =>
	cn(
		"grid grid-cols-1 gap-4",
		count > 1 && (count > 4 ? "@xs:grid-cols-2" : "xs:grid-cols-2"),
		count === 3 && "xs:[&>:last-child]:col-span-2 @3xl:[&>:last-child]:!col-span-1",
		count > 1 && (count % 3 ? count > 2 && "@3xl:grid-cols-4" : "@3xl:grid-cols-3"),
	);

export const searchFor = (...words: (string | null)[]) =>
	`/search?q=${encodeURIComponent(words.filter(Boolean).join(" "))}`;
export const monthName = (t: number) => formatDate(t, { month: "long", year: "numeric" });
/** The first moment, by the clock here, of "2026-12-14" or "2026-12", `later` days on. */
export function dayStart(date: string, later = 0): number {
	const [y, m, d = 1] = date.split("-").map(Number);
	return new Date(y, m - 1, d + later).getTime();
}
export const songKeyOf = (s: SavedSong) => s.uri ?? `${s.name}\u0001${s.artist}`;

/** Opens the stats of a song or an artist, or if they were never played the artist's page or a search. */
export function useOpen() {
	const navigate = useNavigate();
	const history = () => useHistory.getState().dataset;
	return {
		song: (s: { name: string; artist: string | null; uri: string | null }) => {
			const ds = history();
			const ref = ds && findTrack(ds, s.uri, s.name, s.artist ?? undefined);
			if (ref) openEntity({ ref });
			else void navigate(searchFor(s.name, s.artist));
		},
		artist: (a: { name: string; uri: string | null }) => {
			const ds = history();
			const ref = ds && findEntity(ds, "artist", a.name);
			const id = artistIdIn(a.uri);
			if (ref) openEntity({ ref });
			else void navigate(id ? `/artist/${id}` : searchFor(a.name));
		},
	};
}
