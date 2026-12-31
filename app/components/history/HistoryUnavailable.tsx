import { CircleAlert, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { Button } from "../ui/Button";

/**
 * Why the saved history couldn't be opened (locked, damaged, from a newer version...), with Try again; nothing
 * while it's fine. Shown in place of an empty history or a nudge to import one: the history is there. One that
 * can't be read can be deleted, on the Import page, which passes the button (`deletion`): an export goes back in there.
 */
export function HistoryUnavailable({ className, deletion }: { className?: string; deletion?: ReactNode }) {
	const storageError = useHistory((s) => s.storageError);
	const unreadable = useHistory((s) => s.unreadable);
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
			<span className="min-w-0 grow basis-48">
				<span className="font-semibold text-fg">
					Your listening history couldn't be opened, so new plays aren't being saved.
				</span>{" "}
				<span className="text-muted">
					{storageError}
					{unreadable ? (
						<>
							{" "}
							It's kept as it is. If reloading or updating Statsify doesn't help,{" "}
							{deletion ? (
								"delete it"
							) : (
								<Link to="/import" className="font-semibold text-fg underline underline-offset-2 hover:no-underline">
									delete it on the Import page
								</Link>
							)}{" "}
							and import your export again.
						</>
					) : null}
				</span>
			</span>
			<Button
				variant="outline"
				size="sm"
				icon={<RefreshCw aria-hidden className="size-4" />}
				onClick={() => void retry()}
			>
				Try again
			</Button>
			{unreadable ? deletion : null}
		</div>
	);
}
