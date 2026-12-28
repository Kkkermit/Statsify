import { CircleAlert, RefreshCw } from "lucide-react";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { Button } from "../ui/Button";

/**
 * Why the saved history couldn't be opened (locked, damaged, from a newer version...), with Try again; nothing
 * while it's fine. Shown in place of an empty history or a nudge to import one: the history is there.
 */
export function HistoryUnavailable({ className }: { className?: string }) {
	const storageError = useHistory((s) => s.storageError);
	const retry = useHistory((s) => s.retry);
	if (!storageError) return null;
	return (
		<div
			role="alert"
			className={cn(
				"flex flex-wrap items-center gap-3 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm",
				className,
			)}
		>
			<CircleAlert aria-hidden className="size-4 shrink-0 text-danger" />
			<span className="min-w-0 flex-1">
				<span className="font-semibold text-fg">
					Your listening history couldn't be opened, so new plays aren't being saved.
				</span>{" "}
				<span className="text-muted">{storageError}</span>
			</span>
			<Button
				variant="outline"
				size="sm"
				icon={<RefreshCw aria-hidden className="size-4" />}
				onClick={() => void retry()}
			>
				Try again
			</Button>
		</div>
	);
}
