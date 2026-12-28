import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { useAuth } from "../spotify/auth";

/** What each page was set to, by its history entry and the name of the choice. */
const left = new Map<string, unknown>();
// Another account can follow without the app starting again, and Back would show it this one's words.
useAuth.subscribe((state, previous) => {
	if (state.session !== previous.session) left.clear();
});

/**
 * `useState` for how a page is being looked at (its filter, sort or range): Back and Forward show
 * the page as it was left, at the place it was left (`useRouteFocus`), while opening it afresh
 * starts from `initial`. A link from a page to itself (a folder, another chart) carries the choice
 * over. Kept in memory only.
 */
export function useBackState<T>(name: string, initial: T): [T, (value: T) => void] {
	const { key } = useLocation();
	const id = `${key} ${name}`;
	const [value, setValue] = useState<T>(() => (left.has(id) ? (left.get(id) as T) : initial));
	// By the entry on screen now: changing a page's address (a tab, a search) gives it a new one,
	// and Back can lead to another entry of the page already on screen.
	const [shownId, setShownId] = useState(id);
	if (shownId !== id) {
		setShownId(id);
		if (left.has(id)) setValue(left.get(id) as T);
	}
	useEffect(() => {
		left.set(id, value);
	}, [id, value]);
	return [value, setValue];
}
