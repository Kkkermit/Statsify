import { SlidersHorizontal } from "lucide-react";
import type { CardsPage } from "../../settings/layout";
import { setCardOptions, setSongListOptions, useCardOptions, useSongListOptions } from "../../settings/pageOptions";
import { ChoiceMenu } from "../ui/ChoiceMenu";
import type { MenuItem } from "../ui/Menu";

/** The columns a song list can show or hide (Date added only where songs have one: playlists, Liked Songs). */
export type SongColumn = "album" | "added" | "duration";
const COLUMN_NAMES: Record<SongColumn, string> = { album: "Album", added: "Date added", duration: "Length" };

/** The pages' round outlined controls (the sort direction beside it on a playlist). */
const BUTTON =
	"grid size-10 shrink-0 place-items-center rounded-full border border-line-strong text-muted transition-colors hover:text-fg aria-expanded:bg-surface-3 aria-expanded:text-fg";

function ViewMenu({ items }: { items: MenuItem[] }) {
	return (
		<ChoiceMenu
			label="View options"
			items={items}
			plain
			className={BUTTON}
			trigger={<SlidersHorizontal aria-hidden className="size-4" />}
		/>
	);
}

const radio = (group: string, label: string, checked: boolean, onSelect: () => void): MenuItem => ({
	label,
	kind: "radio",
	group,
	checked,
	onSelect,
});

/**
 * View options of a song list: Comfortable or Compact rows, and which of `columns` show. Every song
 * list (Playlist, Album, Liked Songs, Top tracks, Recently played) shares them.
 */
export function SongViewOptions({ columns }: { columns: readonly SongColumn[] }) {
	const options = useSongListOptions();
	return (
		<ViewMenu
			items={[
				radio("Density", "Comfortable", options.density === "comfortable", () =>
					setSongListOptions({ density: "comfortable" }),
				),
				radio("Density", "Compact", options.density === "compact", () => setSongListOptions({ density: "compact" })),
				...columns.map((column): MenuItem => ({
					label: COLUMN_NAMES[column],
					kind: "checkbox",
					group: "Columns",
					checked: options[column],
					onSelect: () => setSongListOptions({ [column]: !options[column] }),
				})),
			]}
		/>
	);
}

/** View options of a page of cards: a grid or a list, small or large. */
export function CardViewOptions({ page }: { page: CardsPage }) {
	const { view, size } = useCardOptions(page);
	const set = (patch: Parameters<typeof setCardOptions>[1]) => () => setCardOptions(page, patch);
	return (
		<ViewMenu
			items={[
				radio("Layout", "Grid", view === "grid", set({ view: "grid" })),
				radio("Layout", "List", view === "list", set({ view: "list" })),
				radio("Size", "Small", size === "small", set({ size: "small" })),
				radio("Size", "Large", size === "large", set({ size: "large" })),
			]}
		/>
	);
}
