import { cn } from "../../lib/cn";
import { Skeleton } from "../ui/Feedback";

const WIDTHS = ["w-3/4", "w-1/2", "w-5/6", "w-2/3", "w-3/5", "w-4/5", "w-1/2", "w-2/3"];

export function LyricsSkeleton({ variant }: { variant: "full" | "card" }) {
	const full = variant === "full";
	return (
		<div role="status" aria-label="Loading lyrics" className={cn("mx-auto w-full", full ? "max-w-[min(100%,72rem)] space-y-5 px-4 pt-[18vh] sm:px-6 lg:px-10" : "space-y-3 py-2")}>
			{(full ? WIDTHS : WIDTHS.slice(0, 4)).map((w, i) => (
				<Skeleton key={i} className={cn(w, full ? "h-9 rounded-xl sm:h-11" : "h-6")} />
			))}
		</div>
	);
}
