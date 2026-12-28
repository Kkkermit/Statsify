import { useCallback, type MouseEvent } from "react";
import { useLocation, useNavigate, type NavigateFunction } from "react-router";

/** React Router keeps the position in the history here; 0 is the first page. */
const canGoBack = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

/** Going back takes the browser a moment: until then the address still says lyrics, and another press would go back twice. */
let goingBack = false;

/** By the address, which is ahead of the page on show while its code is on its way. */
export function toggleLyrics(navigate: NavigateFunction): void {
	if (goingBack) return;
	if (window.location.pathname !== "/lyrics") navigate("/lyrics");
	else if (canGoBack()) {
		goingBack = true;
		window.addEventListener("popstate", () => (goingBack = false), { once: true });
		navigate(-1);
	} else navigate("/now-playing");
}

/** Opens the lyrics page, or goes back from it. */
export function useLyricsToggle(): { on: boolean; toggle: (e: MouseEvent) => void } {
	const { pathname } = useLocation();
	const navigate = useNavigate();
	// The second click of a double-click would undo the first.
	const toggle = useCallback((e: MouseEvent) => e.detail < 2 && toggleLyrics(navigate), [navigate]);
	return { on: pathname === "/lyrics", toggle };
}
