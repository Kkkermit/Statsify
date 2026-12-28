/**
 * Which of the app's dialogs are open. A modal dialog sits in the browser's top layer, above any z-index, and
 * makes the rest of the page inert, so app-wide layers such as toasts draw inside the one on top.
 */
import { useSyncExternalStore } from "react";

/** In the order they opened. */
let open: readonly HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

function set(next: readonly HTMLDialogElement[]) {
	open = next;
	listeners.forEach((listener) => listener());
}

/** Returns the function that notes it closed. */
export function dialogOpened(dialog: HTMLDialogElement): () => void {
	set([...open.filter((d) => d !== dialog), dialog]);
	return () => set(open.filter((d) => d !== dialog));
}

/**
 * The dialog on top. One closed with Esc is reported closed only a moment later, so those the browser has
 * already closed don't count: a layer drawn into one would vanish with it.
 */
export function topDialog(): HTMLDialogElement | null {
	return open.findLast((d) => d.open) ?? null;
}

export function useTopDialog(): HTMLDialogElement | null {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		topDialog,
		() => null,
	);
}
