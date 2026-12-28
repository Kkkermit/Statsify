import { startTransition, useCallback, useOptimistic } from "react";
import { useSearchParams } from "react-router";

/**
 * A choice of what a page shows, kept in its address (`?name=value`): a link can lead to it, and a
 * reload, Back and Forward show it again. What the page starts with stays out of the address, so
 * its plain link starts it afresh, and a value `isChoice` doesn't know counts as that. How it's
 * looked at (a filter, a sort) goes in `useBackState` instead.
 *
 * Gives what the page shows, how to choose, and what is chosen. A change of address is drawn in the
 * background before the page shows it, which can take a long history a moment: the control for it
 * shows `chosen`, which changes at once.
 */
export function useAddressState<T extends string>(
	name: string,
	initial: T,
	isChoice: (value: string) => boolean,
): [shown: T, choose: (value: T) => void, chosen: T] {
	const [params, setParams] = useSearchParams();
	const asked = params.get(name);
	const shown = asked !== null && isChoice(asked) ? (asked as T) : initial;
	const [chosen, setChosen] = useOptimistic(shown);
	const choose = useCallback(
		(next: T) =>
			startTransition(() => {
				setChosen(next);
				// The address as it is now, not as last drawn, which may lack a choice made just before.
				const changed = new URLSearchParams(window.location.search);
				if (next === initial) changed.delete(name);
				else changed.set(name, next);
				setParams(changed, { replace: true });
			}),
		[setChosen, setParams, name, initial],
	);
	return [shown, choose, chosen];
}
