import { useCallback, useState, type ReactNode, type RefCallback } from "react";

type Key = string | number;

/** For the element that animates: spread after its own props. Empty until its item has gone. */
interface Leaving {
	inert?: true;
	ref?: RefCallback<HTMLElement>;
}

interface PresenceProps<T> {
	items: readonly T[];
	keyOf: (item: T) => Key;
	children: (item: T, leaving: Leaving) => ReactNode;
}

interface Entry<T> {
	key: Key;
	item: T;
	leaving: boolean;
}

/** The items to draw: those there are, and among them, where they were, those that have just gone. */
function withLeaving<T>(items: readonly T[], keyOf: (item: T) => Key, before: Entry<T>[]): Entry<T>[] {
	const entries = items.map((item) => ({ key: keyOf(item), item, leaving: false }));
	const keys = new Set(entries.map((e) => e.key));
	before.forEach((e, i) => {
		if (!keys.has(e.key)) entries.splice(i, 0, { ...e, leaving: true });
	});
	return entries;
}

/**
 * Draws items that animate in and out, such as toasts: one that has gone stays, inert, until its
 * element has finished leaving. The element says how in CSS transitions: `starting:` classes are
 * where it comes in from, `leaving:` ones (index.css) where it goes. Cut short, either way turns
 * round from where it had got to; with reduced motion there is nothing to wait for. A browser
 * without `@starting-style` (Safari before 17.5) shows it in place straight away.
 */
export function Presence<T>({ items, keyOf, children }: PresenceProps<T>) {
	const [drawn, setDrawn] = useState<Entry<T>[]>([]);
	const entries = withLeaving(items, keyOf, drawn);
	if (entries.length !== drawn.length || entries.some((e, i) => e.item !== drawn[i].item || e.leaving !== drawn[i].leaving)) setDrawn(entries);
	const remove = useCallback((key: Key) => setDrawn((all) => all.filter((e) => e.key !== key)), []);
	return entries.map((e) => (
		<Present key={e.key} entry={e} onLeft={remove}>
			{children}
		</Present>
	));
}

function Present<T>({ entry: { key, item, leaving }, onLeft, children }: { entry: Entry<T>; onLeft: (key: Key) => void; children: PresenceProps<T>["children"] }) {
	const leave = useCallback(
		(el: HTMLElement | null) => {
			// The transitions `inert` has just started: none with reduced motion, nor in jsdom.
			const running = el?.getAnimations?.() ?? [];
			let waiting = true;
			if (running.length) void Promise.allSettled(running.map((a) => a.finished)).then(() => waiting && onLeft(key));
			else onLeft(key);
			return () => {
				waiting = false;
			};
		},
		[key, onLeft],
	);
	return children(item, leaving ? { inert: true, ref: leave } : {});
}
