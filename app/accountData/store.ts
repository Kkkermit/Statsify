/**
 * The parts of a Spotify export the signed-in account (or the demo) has kept. Loaded by the first
 * view that shows any of it, never at start-up.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { currentSession, useAuth } from "../spotify/auth";
import { useAccountId } from "../spotify/queries";
import { loadAccountData, onAccountDataChangedElsewhere, updateAccountData } from "./storage";
import type { AccountData, PartId, Parts } from "./types";
import { mergePart, sanitizeAccountData } from "./parts";

interface AccountDataStore {
	owner: string | null;
	data: AccountData | null;
	status: "idle" | "loading" | "ready";
	/** Why the kept parts couldn't be read. */
	error: string | null;
}

const IDLE: AccountDataStore = { owner: null, data: null, status: "idle", error: null };

export const useAccountData = create<AccountDataStore>(() => IDLE);

// One account's data never shows for the next.
useAuth.subscribe((state, before) => {
	if (state.session !== before.session || state.status !== before.status) useAccountData.setState(IDLE);
});

/** What the demo starts with. */
const sample = async () => (await import("./demo")).demoAccountData();

/** Read what is kept for `owner`, unless it is already open. */
export async function openAccountData(owner: string, again = false): Promise<void> {
	const state = useAccountData.getState();
	if (state.owner === owner && state.status !== "idle" && !again) return;
	const session = currentSession();
	// Not once something was kept or removed meanwhile: that is newer than what this read.
	const current = () => {
		const now = useAccountData.getState();
		return currentSession() === session && now.owner === owner && now.status === "loading";
	};
	useAccountData.setState({ owner, data: null, status: "loading", error: null });
	try {
		let data = sanitizeAccountData(await loadAccountData(owner), owner);
		if (!data && owner === "demo") data = await sample();
		if (current()) useAccountData.setState({ data, status: "ready" });
	} catch (err) {
		if (current())
			useAccountData.setState({ status: "ready", error: err instanceof Error ? err.message : String(err) });
	}
}

/** What is kept for the signed-in account, read when first asked for. */
export function useKeptData(): { data: AccountData | null; loading: boolean; error: string | null; retry: () => void } {
	const demo = useAuth((s) => s.status === "demo");
	const account = useAccountId();
	const owner = demo ? "demo" : account;
	const state = useAccountData();
	useEffect(() => {
		if (owner) void openAccountData(owner);
	}, [owner, state.status]);
	const mine = state.owner === owner;
	return {
		data: mine ? state.data : null,
		loading: Boolean(owner) && !(mine && state.status === "ready"),
		error: mine ? state.error : null,
		retry: () => {
			if (owner) void openAccountData(owner, true);
		},
	};
}

// Another tab kept or removed something: show what is kept now.
onAccountDataChangedElsewhere((owner) => {
	const session = currentSession();
	const showing = () => useAccountData.getState().owner === owner && useAccountData.getState().status === "ready";
	if (!showing()) return;
	void loadAccountData(owner)
		.then((stored) => {
			if (currentSession() !== session || !showing()) return;
			useAccountData.setState({ data: sanitizeAccountData(stored, owner), error: null });
		})
		// What is on screen stays; opening the page again says what's wrong.
		.catch(() => undefined);
});

async function change(owner: string, next: (kept: AccountData) => AccountData): Promise<void> {
	const session = currentSession();
	// The demo starts from its sample, as the page showing it does.
	const start = (owner === "demo" ? await sample() : null) ?? { version: 1, owner, parts: {}, importedAt: {} };
	const data = await updateAccountData(owner, (stored) => {
		const result = next(sanitizeAccountData(stored, owner) ?? start);
		// Nothing left: nothing stays stored either. (The demo's sample would come back.)
		return owner !== "demo" && Object.keys(result.parts).length === 0 ? null : result;
	});
	if (currentSession() === session) useAccountData.setState({ owner, data, status: "ready", error: null });
}

/** Keep `ids` of what an import found, with what is already kept. */
export function keepParts(
	owner: string,
	found: Partial<Parts>,
	ids: readonly PartId[],
	now = Date.now(),
): Promise<void> {
	return change(owner, (kept) => {
		const next: AccountData = { ...kept, parts: { ...kept.parts }, importedAt: { ...kept.importedAt } };
		for (const id of ids) {
			if (!found[id]) continue;
			mergePart(next.parts, id, found);
			next.importedAt[id] = now;
		}
		return next;
	});
}

/** Forget `ids`, or everything. */
export function removeParts(owner: string, ids: readonly PartId[]): Promise<void> {
	return change(owner, (kept) => {
		const next: AccountData = { ...kept, parts: { ...kept.parts }, importedAt: { ...kept.importedAt } };
		for (const id of ids) {
			delete next.parts[id];
			delete next.importedAt[id];
		}
		return next;
	});
}
