/**
 * The parts of a Spotify export the signed-in account (or the demo) has kept. Loaded by the first
 * view that shows any of it, never at start-up.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { currentSession, useAuth } from "../spotify/auth";
import { useAccountId } from "../spotify/queries";
import { loadAccountData, updateAccountData } from "./storage";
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

/** Read what is kept for `owner`, unless it is already open. */
export async function openAccountData(owner: string, again = false): Promise<void> {
	const state = useAccountData.getState();
	if (state.owner === owner && state.status !== "idle" && !again) return;
	const session = currentSession();
	const current = () => currentSession() === session && useAccountData.getState().owner === owner;
	useAccountData.setState({ owner, data: null, status: "loading", error: null });
	try {
		let data = sanitizeAccountData(await loadAccountData(owner), owner);
		if (!data && owner === "demo") data = (await import("./demo")).demoAccountData();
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

async function change(owner: string, next: (kept: AccountData) => AccountData): Promise<void> {
	const session = currentSession();
	const data = await updateAccountData(owner, (stored) => {
		// The demo starts from its sample, as the page showing it does.
		const shown = useAccountData.getState();
		const kept = sanitizeAccountData(stored, owner) ?? (owner === "demo" && shown.owner === owner ? shown.data : null);
		return next(kept ?? { version: 1, owner, parts: {}, importedAt: {} });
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
