import { useEffect, useState } from "react";
import { useLocation } from "react-router";

/** What each page of this visit was set to, by its history entry and the name of the choice. */
const left = new Map<string, unknown>();

/**
 * `useState` for how a page is being looked at (its filter, sort or range): Back and Forward show
 * the page as it was left, at the place it was left (`useRouteFocus`), while opening it afresh
 * starts from `initial`. Kept for this visit only, in memory.
 */
export function useBackState<T>(name: string, initial: T): [T, (value: T) => void] {
	const { key } = useLocation();
	const id = `${key} ${name}`;
	const [value, setValue] = useState<T>(() => (left.has(id) ? (left.get(id) as T) : initial));
	// By the entry on screen now: changing a page's address (a tab, a search) gives it a new one.
	useEffect(() => {
		left.set(id, value);
	}, [id, value]);
	return [value, setValue];
}
