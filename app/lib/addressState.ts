import { useCallback } from "react";
import { useSearchParams } from "react-router";

/**
 * A choice of what a page shows, kept in its address (`?name=value`): a link can lead to it, and a
 * reload, Back and Forward show it again. What the page starts with stays out of the address, so
 * its plain link starts it afresh, and a value `isChoice` doesn't know counts as that. How it's
 * looked at (a filter, a sort) goes in `useBackState` instead.
 */
export function useAddressState<T extends string>(
	name: string,
	initial: T,
	isChoice: (value: string) => boolean,
): [T, (value: T) => void] {
	const [params, setParams] = useSearchParams();
	const asked = params.get(name);
	const value = asked !== null && isChoice(asked) ? (asked as T) : initial;
	const setValue = useCallback(
		(next: T) =>
			setParams(
				(now) => {
					const changed = new URLSearchParams(now);
					if (next === initial) changed.delete(name);
					else changed.set(name, next);
					return changed;
				},
				{ replace: true },
			),
		[setParams, name, initial],
	);
	return [value, setValue];
}
