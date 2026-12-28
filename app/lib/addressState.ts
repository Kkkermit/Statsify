import { startTransition, useCallback, useOptimistic } from "react";
import { useSearchParams } from "react-router";

/**
 * A choice of what a page shows, kept in its address (`?name=value`) so a link can lead to it and
 * Back returns to it. `initial` stays out of the address, and a value `isChoice` refuses counts as
 * `initial`. How a page is looked at (a filter, a sort) goes in `useBackState` instead.
 *
 * A new address is drawn in the background, which a long history can take a moment to do: the
 * control for the choice shows `chosen`, which changes at once.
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
				// The address as it is, not as last drawn, which may lack a choice made just before.
				const changed = new URLSearchParams(window.location.search);
				if (next === initial) changed.delete(name);
				else changed.set(name, next);
				setParams(changed, { replace: true });
			}),
		[setChosen, setParams, name, initial],
	);
	return [shown, choose, chosen];
}
