import { RefreshCw } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { errorMessage } from "../../lib/errors";
import { pluralize } from "../../lib/format";
import { useScrollMore } from "../../lib/hooks";
import { useMyPlaylists } from "../../spotify/queries";
import type { Playlist } from "../../spotify/types";
import { Artwork } from "../media/Artwork";
import { Button } from "../ui/Button";
import { SkeletonRows } from "../ui/Feedback";
import { FilterInput } from "../ui/FilterInput";
import { ROW, ROW_BUTTON } from "./rows";

/** Longer libraries get a filter above the list. */
const FILTER_AFTER = 8;
/** At most this many rows at once; the filter finds the rest. */
const MAX_SHOWN = 200;

/** A playlist to choose: its name is the button's name; who made it and its length, its description. */
function Choice({ playlist: p, chosen, onChoose }: { playlist: Playlist; chosen: boolean; onChoose: () => void }) {
	const about = useId();
	return (
		<li className={ROW}>
			<Artwork images={p.images} size={40} className="size-10" />
			<div className="min-w-0 flex-1">
				<button
					type="button"
					onClick={onChoose}
					aria-current={chosen || undefined}
					aria-describedby={about}
					className={cn(ROW_BUTTON, "text-sm")}
				>
					{p.name}
				</button>
				<p id={about} className="truncate text-xs text-muted">
					{chosen ? "Showing now · " : ""}
					{p.owner.name}
					{p.trackCount !== null ? ` · ${pluralize(p.trackCount, "song")}` : ""}
				</p>
			</div>
		</li>
	);
}

/**
 * The user's playlists (their own and those they follow) to choose one from, in a dialog: a filter
 * once there are more than eight, the one already chosen marked. Loading, failing and empty say so.
 */
export function PlaylistPicker({ chosen, onChoose }: { chosen?: string; onChoose: (playlist: Playlist) => void }) {
	const playlists = useMyPlaylists();
	const [filter, setFilter] = useState("");
	const all = useMemo(() => playlists.data ?? [], [playlists.data]);
	const matching = useMemo(() => {
		const q = filter.trim().toLowerCase();
		return q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all;
	}, [all, filter]);
	// The list scrolls inside the dialog: its bottom edge fades while more playlists are below it.
	const scrollRef = useRef<HTMLUListElement>(null);
	useScrollMore(scrollRef, `${matching.length} ${playlists.isPending}`, "y");

	if (playlists.isPending) return <SkeletonRows rows={4} />;
	if (playlists.isError && !playlists.data) {
		const { title } = errorMessage(playlists.error);
		return (
			<div role="alert" className="flex flex-col items-start gap-3 rounded-xl bg-surface-2 p-4 text-sm">
				<p>
					<span className="font-semibold">{title}.</span> Your playlists couldn't be loaded.
				</p>
				<Button
					variant="outline"
					size="sm"
					icon={<RefreshCw aria-hidden className="size-4" />}
					onClick={() => void playlists.refetch()}
				>
					Try again
				</Button>
			</div>
		);
	}
	if (!all.length)
		return (
			<p className="px-2 py-6 text-center text-sm text-muted">
				You have no playlists yet. Make one in Spotify, and it can show here.
			</p>
		);
	return (
		<div>
			{all.length > FILTER_AFTER ? (
				<div className="mb-3">
					<FilterInput
						value={filter}
						onChange={setFilter}
						label="Filter your playlists"
						placeholder="Filter your playlists"
						className="sm:!w-full"
						focusOnOpen
					/>
				</div>
			) : null}
			{!matching.length ? (
				<p role="status" className="px-2 py-6 text-center text-sm text-muted">
					None of your playlists match “{filter.trim()}”.
				</p>
			) : (
				<>
					<ul
						ref={scrollRef}
						aria-label="Your playlists"
						className="-mx-2 max-h-[min(20rem,45dvh)] scroll-py-12 space-y-0.5 overflow-y-auto p-0.5"
					>
						{matching.slice(0, MAX_SHOWN).map((p) => (
							<Choice key={p.id} playlist={p} chosen={p.id === chosen} onChoose={() => onChoose(p)} />
						))}
					</ul>
					{matching.length > MAX_SHOWN ? (
						<p className="mt-2 text-xs text-muted">
							Showing {MAX_SHOWN} of {matching.length.toLocaleString()}. Filter to find the others.
						</p>
					) : null}
				</>
			)}
		</div>
	);
}
