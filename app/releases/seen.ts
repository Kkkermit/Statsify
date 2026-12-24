/**
 * When each account last looked at New releases (`ss.releases-seen`: account → time): what was
 * found after it is new to them (the sidebar's count, the "New" marks), and an account with no
 * entry has never used it, so nothing is checked in the background for it.
 */
import { readJSON, writeJSON } from "../lib/storage";

const KEY = "ss.releases-seen";
/** Accounts remembered, the most recent kept. */
const MAX_ACCOUNTS = 20;

/** An account's key: "demo", or "user:<id>". */
const ACCOUNT = /^(demo|user:.{1,75})$/;

/** Every account's time, checked: storage can hold anything, and only these are written back. */
function readAll(): Map<string, number> {
	const raw = readJSON<unknown>(KEY, null);
	const out = new Map<string, number>();
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const [account, at] of Object.entries(raw)) {
		if (ACCOUNT.test(account) && typeof at === "number" && Number.isFinite(at) && at >= 0) out.set(account, at);
	}
	return out;
}

export const seenAt = (account: string): number | undefined => readAll().get(account);

export function markSeen(account: string, at = Date.now()): void {
	const all = readAll();
	// Last in the map is the most recent, and the last to be dropped.
	all.delete(account);
	all.set(account, at);
	writeJSON(KEY, Object.fromEntries([...all].slice(-MAX_ACCOUNTS)));
}
