import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { toast } from "../../lib/notify";
import { useShelf } from "../../library/shelf";
import { useLayout } from "../../settings/layout";
import { HOME, sanitizeStart, setStart } from "../../settings/start";
import { SpotifyError } from "../../spotify/client";
import type { StartItem } from "./StartHere";

/**
 * On a page opened as the start page (`location.state.start`): when Spotify says its item isn't
 * there (404, or 400 for an id it can't read), Statsify opens on the Overview from now on, and says
 * so with a way to choose another. Offline, a server error or a rate limit keeps the start page:
 * the item may well be back next time.
 */
export function useStartGone(kind: StartItem["kind"], id: string | undefined, error: unknown): void {
	const { state } = useLocation();
	const navigate = useNavigate();
	const { account } = useShelf();
	const opened = (state as { start?: unknown } | null)?.start === true;
	const gone = opened && error instanceof SpotifyError && (error.status === 404 || error.status === 400);
	useEffect(() => {
		if (!gone) return;
		const start = sanitizeStart(useLayout.getState().start);
		// Once only, and never another start page chosen since (a reload keeps the address's state).
		if (start.kind !== kind || start.id !== id || start.account !== account) return;
		setStart(HOME);
		toast(`${start.name} isn't available any more`, {
			description: "Statsify will open on Overview",
			action: { label: "Choose another", run: () => void navigate("/settings#layout") },
		});
	}, [gone, kind, id, account, navigate]);
}
