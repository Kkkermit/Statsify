/**
 * When each account last looked at New releases: what was found after that is new to them. Nothing
 * is checked in the background for an account without an entry.
 */
import { readJSON, writeJSON } from "../lib/storage";

const KEY = "ss.releases-seen";
const MAX_ACCOUNTS = 20;
const ACCOUNT = /^(demo|user:.{1,75})$/;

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
	// The most recent goes last, and is the last to be dropped.
	all.delete(account);
	all.set(account, at);
	writeJSON(KEY, Object.fromEntries([...all].slice(-MAX_ACCOUNTS)));
}
