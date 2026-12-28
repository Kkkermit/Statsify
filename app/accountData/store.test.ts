import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "../spotify/auth";
import { deleteDataset, loadDataset, saveDataset } from "../history/storage";
import { emptyDataset } from "../history/dataset";
import { DatasetBuilder } from "../history/datasetBuilder";
import * as storage from "./storage";
import { keepParts, openAccountData, removeParts, useAccountData } from "./store";
import { PART_IDS, type Parts } from "./types";

const search = (query: string, day = 1) => ({ at: Date.UTC(2024, 0, day), query, opened: [] });
const FOUND: Partial<Parts> = {
	searches: { searches: [search("abba")] },
	interests: { interests: ["Coffee"] },
	profile: { joinedAt: null, followers: 3, following: null, blocked: null },
};
const kept = async (owner = "me") =>
	Object.keys(((await storage.loadAccountData(owner)) as { parts: object } | undefined)?.parts ?? {});
/** Close the store as signing out does. */
const signOut = () => useAuth.setState((s) => ({ session: s.session + 1 }));

beforeEach(async () => {
	signOut();
	for (const owner of ["me", "demo"]) await storage.updateAccountData(owner, () => null);
});

describe("what is kept of an export", () => {
	it("is what was chosen, and comes back when opened again", async () => {
		await keepParts("me", FOUND, ["searches", "profile", "library"], 1_750_000_000_000);
		signOut();
		expect(useAccountData.getState().data).toBeNull();
		await openAccountData("me");
		const { data } = useAccountData.getState();
		expect(data!.parts).toEqual({ searches: FOUND.searches, profile: FOUND.profile });
		expect(data!.importedAt).toEqual({ searches: 1_750_000_000_000, profile: 1_750_000_000_000 });
	});

	it("goes part by part, and leaves nothing stored once the last is gone", async () => {
		await keepParts("me", FOUND, ["searches", "interests"]);
		await removeParts("me", ["searches"]);
		expect(await kept()).toEqual(["interests"]);
		await removeParts("me", PART_IDS);
		expect(await storage.loadAccountData("me")).toBeUndefined();
		expect(useAccountData.getState()).toMatchObject({ data: null, status: "ready", error: null });
	});

	it("isn't touched by erasing the history, nor the other way round", async () => {
		const builder = new DatasetBuilder(emptyDataset("me"));
		builder.add({
			ts: Date.UTC(2024, 0, 1),
			ms: 60_000,
			track: "A",
			artist: "B",
			album: "C",
			uri: null,
			flags: 0,
			platform: null,
			country: null,
		});
		await saveDataset(builder.finish());
		await keepParts("me", FOUND, ["searches", "interests"]);
		await removeParts("me", ["searches"]);
		expect((await loadDataset("me"))!.ts.length).toBe(1);
		await deleteDataset("me");
		expect(await kept()).toEqual(["interests"]);
	});

	it("survives two changes at once", async () => {
		await Promise.all([
			keepParts("me", FOUND, ["searches"]),
			keepParts("me", FOUND, ["interests"]),
			keepParts("me", FOUND, ["profile"]),
		]);
		expect((await kept()).sort()).toEqual(["interests", "profile", "searches"]);
	});

	it("says there is no room rather than losing it silently, and keeps what was there", async () => {
		await keepParts("me", FOUND, ["interests"]);
		const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
			throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
		});
		await expect(keepParts("me", FOUND, ["searches"])).rejects.toThrow(/no room left to keep this/);
		put.mockRestore();
		expect(await kept()).toEqual(["interests"]);
		expect(Object.keys(useAccountData.getState().data!.parts)).toEqual(["interests"]);
	});

	it("shows what another tab keeps or removes", async () => {
		await openAccountData("me");
		const other = new BroadcastChannel("ss.account-data");
		// The other tab's own copy of this module writes the same record.
		await storage.updateAccountData("me", () => ({ version: 1, owner: "me", parts: FOUND, importedAt: {} }));
		expect(useAccountData.getState().data).toBeNull();
		other.postMessage("me");
		await vi.waitUntil(() => useAccountData.getState().data?.parts.searches);
		await storage.updateAccountData("me", () => null);
		other.postMessage("someone else");
		other.postMessage("me");
		await vi.waitUntil(() => useAccountData.getState().data === null);
		other.close();
	});

	it("kept while it was still opening isn't hidden by what opening read before", async () => {
		const load = storage.loadAccountData;
		let release = () => undefined as void;
		vi.spyOn(storage, "loadAccountData").mockImplementationOnce(async (owner) => {
			const before = await load(owner);
			await new Promise<void>((resolve) => (release = resolve));
			return before;
		});
		const opening = openAccountData("me");
		await keepParts("me", FOUND, ["interests"]);
		release();
		await opening;
		expect(useAccountData.getState().data!.parts.interests).toEqual(FOUND.interests);
	});

	it("in the demo adds to the sample, and what is removed stays removed", async () => {
		// Nothing has shown the sample yet.
		await keepParts("demo", { interests: { interests: ["Coffee"] } }, ["interests"]);
		expect((await kept("demo")).sort()).toEqual([...PART_IDS].sort());
		await removeParts("demo", PART_IDS);
		signOut();
		await openAccountData("demo");
		expect(useAccountData.getState().data!.parts).toEqual({});
	});
});
