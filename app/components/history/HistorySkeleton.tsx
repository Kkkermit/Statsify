import { useHistory } from "../../history/store";
import { useNow } from "../../lib/hooks";
import { ChartFrameSkeleton } from "../charts/ChartFrame";
import { StatTileSkeleton } from "../charts/Charts";

const SLOW_MS = 8_000;

/** The stat tiles and first chart a history page opens with, in the same grid, so nothing jumps. */
export function HistorySkeleton({ label = "Loading your history" }: { label?: string }) {
	const since = useHistory((s) => (s.status === "loading" ? s.loadingSince : null));
	const now = useNow(1_000, since !== null);
	// Another program may hold the database, or the disk be busy or asleep.
	const slow = since !== null && now - since >= SLOW_MS;
	return (
		<div role="status" aria-label={label}>
			{slow ? (
				<p className="mb-4 text-sm text-muted">
					Opening your listening history is taking longer than usual: another program may be using it, or the disk may
					be busy. New plays are saved as soon as it opens.
				</p>
			) : null}
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-2 @3xl:grid-cols-4">
				{Array.from({ length: 4 }, (_, i) => (
					<StatTileSkeleton key={i} />
				))}
			</div>
			<ChartFrameSkeleton className="mt-6" />
		</div>
	);
}
