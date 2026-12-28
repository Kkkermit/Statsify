import { useCallback } from "react";
import { useLocation, useNavigate, type NavigateFunction } from "react-router";

/** React Router keeps the position in the history here; 0 is the first page. */
const canGoBack = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

export function toggleLyrics(navigate: NavigateFunction, pathname: string): void {
	if (pathname !== "/lyrics") navigate("/lyrics");
	else if (canGoBack()) navigate(-1);
	else navigate("/now-playing");
}

/** Opens the lyrics page, or goes back from it. */
export function useLyricsToggle(): { on: boolean; toggle: () => void } {
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const toggle = useCallback(() => toggleLyrics(navigate, pathname), [navigate, pathname]);
	return { on: pathname === "/lyrics", toggle };
}
