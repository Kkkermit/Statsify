import { CloudOff, RefreshCw } from "lucide-react";
import { errorMessage } from "../../lib/errors";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Feedback";

/** Over a list kept on this device (`library/cache.ts`) when Spotify couldn't say whether it changed. */
export function KeptCopyNotice({ error, onRetry }: { error: unknown; onRetry: () => void }) {
	const { title } = errorMessage(error);
	return (
		<div role="status" className="mb-4">
			<Notice tone="warning" icon={<CloudOff />}>
				<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
					<p>
						<span className="font-semibold">{title}.</span> Showing the copy saved on this device, which may be out of
						date.
					</p>
					<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} onClick={onRetry}>
						Try again
					</Button>
				</div>
			</Notice>
		</div>
	);
}
