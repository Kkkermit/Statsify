/**
 * localStorage that never throws (private mode, a full quota, storage turned off) and that holds
 * for the session whatever localStorage refused, so the app reads back what it wrote: a refreshed
 * sign-in, or the settings the desktop app put back (`keptState.ts`). The app's own code uses
 * `appStorage` (`storage.ts`) instead.
 */
import { devlog } from "./devlog";

/** What localStorage refused; null for a removal. */
const refused = new Map<string, string | null>();

export function getLocal(key: string): string | null {
	if (refused.has(key)) return refused.get(key) ?? null;
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

/** False if localStorage refused the value, which then lasts only as long as this session. */
export function setLocal(key: string, value: string): boolean {
	try {
		localStorage.setItem(key, value);
		refused.delete(key);
		return true;
	} catch (err) {
		if (!refused.has(key)) devlog.warn("storage", `Couldn't save ${key} (${value.length} characters): it lasts until the app closes`, err);
		refused.set(key, value);
		return false;
	}
}

export function removeLocal(key: string): void {
	try {
		localStorage.removeItem(key);
		refused.delete(key);
	} catch {
		refused.set(key, null);
	}
}

/** Whether something written this session never reached localStorage. */
export function localBehind(): boolean {
	return refused.size > 0;
}

if (typeof window !== "undefined") {
	// Fires when another tab wrote the key: that value is newer than the one refused here. This
	// module loads before any store follows other tabs, so they read the other tab's value.
	window.addEventListener("storage", (event) => {
		try {
			if (event.storageArea !== null && event.storageArea !== localStorage) return;
		} catch {
			return;
		}
		if (event.key === null) refused.clear();
		else refused.delete(event.key);
	});
}

export function resetWebStorageForTests(): void {
	refused.clear();
}
