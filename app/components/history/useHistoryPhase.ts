import { useHistory } from "../../history/store";
import { useAuth } from "../../spotify/auth";
import { useMe } from "../../spotify/queries";

type HistoryPhase =
	| { phase: "ready" }
	| { phase: "loading" }
	| { phase: "error"; error: unknown; retry: () => void }
	/** The history is there but couldn't be read: `HistoryUnavailable` says why. */
	| { phase: "unavailable" };

/**
 * Whether the saved history can be shown yet. It's kept per account, so it opens once Spotify has said who is signed
 * in; when that request fails it can't, and pages show the error rather than load for ever.
 */
export function useHistoryPhase(): HistoryPhase {
	const status = useHistory((s) => s.status);
	const unavailable = useHistory((s) => s.storageError !== null);
	const demo = useAuth((s) => s.status === "demo");
	const me = useMe();
	if (status === "ready") return unavailable ? { phase: "unavailable" } : { phase: "ready" };
	if (status === "idle" && !demo && me.isError && !me.isFetching) {
		return { phase: "error", error: me.error, retry: () => void me.refetch() };
	}
	return { phase: "loading" };
}
