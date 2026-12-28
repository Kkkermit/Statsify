import { keep, keepDefault } from "./keptState";
import { getLocal, removeLocal, setLocal } from "./webStorage";

/**
 * localStorage for the app's own keys. It never throws, reads back for the session what
 * localStorage refused (`webStorage.ts`), and in the desktop app saves each write outside the
 * WebView too (`keptState.ts`). Every write goes through it, persisted stores' included.
 */
export const appStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } = {
	getItem: getLocal,
	// `keep` comes first: until the desktop copy has been read, it needs what the key held.
	setItem(key, value) {
		keep(key, value);
		setLocal(key, value);
	},
	removeItem(key) {
		keep(key, null);
		removeLocal(key);
	},
};

export function readJSON<T>(key: string, fallback: T): T {
	try {
		const raw = appStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}

export function writeJSON(key: string, value: unknown): void {
	appStorage.setItem(key, JSON.stringify(value));
}

export function removeKey(key: string): void {
	appStorage.removeItem(key);
}

/** Whether the browser refused to store something for want of room (Firefox's error has its own name). */
export const isStorageFull = (err: unknown): boolean =>
	err instanceof DOMException && /quota/i.test(`${err.name} ${err.message}`);

/** `err` as the user should read it. */
export function storageError(err: unknown): unknown {
	if (isStorageFull(err))
		return new Error("Your browser has no room left to keep this. Free up some disk space, then try again.");
	// Chromium's limit for one record.
	if (err instanceof DOMException && err.message.includes("too large"))
		return new Error("This is more than a browser can keep in one piece. The desktop app can.");
	return err;
}

/**
 * A persisted store's `migrate`: takes what another version stored as it is, for the store's
 * `merge` to check. Without one Zustand drops it, and going to an older or newer Statsify and back
 * would reset the store.
 */
export function anyVersion<T>(persisted: unknown): T {
	return persisted as T;
}

interface PersistedStore {
	getInitialState: () => unknown;
	persist: {
		getOptions: () => { name?: string; version?: number; partialize?: (state: never) => unknown };
		rehydrate: () => Promise<void> | void;
	};
}

const persisted: PersistedStore[] = [];

/**
 * Keep a persisted store in step with the app's other tabs. Each tab writes the whole store back
 * on every change, so a tab opened earlier would otherwise undo what another has saved since.
 */
export function followOtherTabs(store: PersistedStore): void {
	persisted.push(store);
	const { name, version = 0, partialize = (state: never) => state } = store.persist.getOptions();
	if (name) keepDefault(name, () => JSON.stringify({ state: partialize(store.getInitialState() as never), version }));
	if (typeof window === "undefined") return;
	window.addEventListener("storage", (event) => {
		// A null key: another tab cleared all of the app's storage.
		if (event.key !== name && event.key !== null) return;
		// Only what this version saved: a tab running another one would have it migrated and written
		// back, and the two would trade it forever.
		if (event.newValue !== null) {
			try {
				if ((JSON.parse(event.newValue) as { version?: unknown } | null)?.version !== version) return;
			} catch {
				return;
			}
		}
		void store.persist.rehydrate();
	});
}

/** Read every persisted store again, after storage was put back (`keptState.ts`). */
export async function rehydrateStores(): Promise<void> {
	await Promise.all(persisted.map((store) => store.persist.rehydrate()));
}

/** The stores `followOtherTabs` registered. */
export function persistedStoresForTests(): readonly PersistedStore[] {
	return persisted;
}
