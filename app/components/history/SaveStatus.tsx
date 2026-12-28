import { useQuery } from "@tanstack/react-query";
import { Database, LoaderCircle, RefreshCw } from "lucide-react";
import { useHistory } from "../../history/store";
import { storageInfo } from "../../history/storage";
import { syncRecentPlays, useSyncStatus } from "../../history/sync";
import { errorMessage } from "../../lib/errors";
import { formatRelative, pluralize } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { toast } from "../../lib/notify";
import { IS_MAC } from "../../lib/platform";
import { SpotifyError } from "../../spotify/client";
import { Button } from "../ui/Button";
import { HistoryUnavailable } from "./HistoryUnavailable";

function formatBytes(n: number): string {
	if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
	return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Why the last sync saved nothing: this device's own words for a failed save, the app's for Spotify's refusals. */
function failure(error: unknown, saveFailed: boolean): string {
	if (saveFailed) return `Couldn't save new plays: ${error instanceof Error ? error.message : String(error)}`;
	if (error instanceof SpotifyError && error.code === "network") return "Couldn't reach Spotify to save new plays.";
	return `New plays weren't saved: ${errorMessage(error).title}.`;
}

/**
 * Where history is saved and when new plays were last picked up, with "Save new plays now".
 * Shown on the Streams and Import pages.
 */
export function SaveStatus() {
	const owner = useHistory((s) => s.owner);
	const updatedAt = useHistory((s) => s.dataset?.updatedAt ?? 0);
	const storageError = useHistory((s) => s.storageError);
	const sync = useSyncStatus();
	const now = useNow(30_000);
	const info = useQuery({
		queryKey: ["history-storage", owner, updatedAt],
		queryFn: storageInfo,
		enabled: Boolean(owner && owner !== "demo"),
		staleTime: 60_000,
	});

	if (!owner) return null;
	if (storageError) return <HistoryUnavailable />;
	if (owner === "demo") {
		return <p className="text-sm text-muted">Demo mode: this history is generated sample data.</p>;
	}

	const saveNow = async () => {
		try {
			const added = await syncRecentPlays(owner);
			toast(added ? `Saved ${pluralize(added, "new play")}` : "You're up to date", {
				tone: "success",
			});
		} catch (err) {
			const { title, detail } = errorMessage(err);
			toast(useSyncStatus.getState().saveFailed ? "Couldn't save new plays" : title, { description: detail, tone: "error" });
		}
	};

	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
			<span className="inline-flex min-w-0 items-center gap-2">
				<Database aria-hidden className="size-4 shrink-0 text-accent-text" />
				{info.data ? (
					<span className="min-w-0">
						Saved on this {IS_MAC ? "Mac" : "PC"} in{" "}
						<span className="font-semibold break-all text-fg" data-tip={info.data.path}>
							{info.data.path.split(/[\\/]/).pop()}
						</span>{" "}
						· {pluralize(info.data.plays, "play")} · {formatBytes(info.data.bytes)}
					</span>
				) : (
					<span>Saved on this device.</span>
				)}
			</span>
			<span role="status" className="inline-flex items-center gap-1.5">
				{sync.syncing ? (
					<>
						<LoaderCircle aria-hidden className="size-4 animate-spin" /> Saving new plays…
					</>
				) : sync.error != null ? (
					<span className="text-warning">{failure(sync.error, sync.saveFailed)}</span>
				) : sync.lastSync ? (
					<>New plays saved {formatRelative(sync.lastSync, now)}</>
				) : null}
			</span>
			<Button
				variant="ghost"
				size="sm"
				// Its text lines up with the rest when it wraps under it on a phone.
				className="-ml-4"
				icon={<RefreshCw aria-hidden className="size-4" />}
				disabled={sync.syncing}
				onClick={() => void saveNow()}
			>
				Save new plays now
			</Button>
		</div>
	);
}
