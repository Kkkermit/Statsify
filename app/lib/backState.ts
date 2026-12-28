import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { useAuth } from "../spotify/auth";

/** What each page was set to, by history entry and name of the choice. */
const left = new Map<string, unknown>();
// Another account can follow in the same run, and Back would show it this one's searches.
useAuth.subscribe((state, previous) => {
	if (state.session !== previous.session) left.clear();
});

/**
 * `useState` for how a page is looked at (its filter, sort or range): Back and Forward show the
 * page as it was left, while opening it afresh starts from `initial`. A link from a page to itself
 * carries the choice over. Kept in memory only.
 */
export function useBackState<T>(name: string, initial: T): [T, (value: T) => void] {
	const { key } = useLocation();
	const id = `${key} ${name}`;
	const [value, setValue] = useState<T>(() => (left.has(id) ? (left.get(id) as T) : initial));
	// The entry can change while the page stays on screen: by its own address, or by Back.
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
