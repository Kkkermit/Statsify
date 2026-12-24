import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { useShelf } from "../../library/shelf";
import { useLayout } from "../../settings/layout";
import { sanitizeStart, startGone } from "../../settings/start";
import { SpotifyError } from "../../spotify/client";
import type { StartItem } from "./StartHere";

/**
 * On a page opened as the start page: when Spotify says its item isn't there (404, or 400 for an id
 * it can't read), Statsify opens on the Overview from now on. Offline, a server error or a rate
 * limit keeps the start page: the item may well be back next time.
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
		if (start.kind === kind && start.id === id && start.account === account) startGone(start.name, navigate);
	}, [gone, kind, id, account, navigate]);
}
