import { openDB } from "idb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type { RecentPlay } from "../spotify/types";

vi.mock("../spotify/endpoints", async (orig) => ({
	...(await orig<typeof Endpoints>()),
	getRecentlyPlayed: vi.fn(),
}));

const ep = await import("../spotify/endpoints");
const { emptyDataset } = await import("./dataset");
const { DatasetBuilder } = await import("./datasetBuilder");
const storage = await import("./storage");
const { deleteDataset, loadDataset, saveDataset } = storage;
const { useHistory, mutate } = await import("./store");
const { mergeRecentPlays, syncRecentPlays, useSyncStatus } = await import("./sync");

function recent(ts: number, name: string, dur = 180_000): RecentPlay {
	return {
		playedAt: new Date(ts).toISOString(),
		track: {
			id: name,
			kind: "track",
			name,
			uri: "",
			durationMs: dur,
			explicit: false,
			popularity: null,
			previewUrl: null,
			artists: [{ id: "a", name: "Artist", uri: "" }],
			album: { id: "al", name: "Album", uri: "", images: [], albumType: "album", releaseDate: null, releaseYear: null, artists: [] },
			trackNumber: 1,
			isLocal: false,
			url: "",
		},
	};
}

async function seed(owner: string, plays: number) {
	const b = new DatasetBuilder(emptyDataset(owner));
	for (let i = 0; i < plays; i++) b.add({ ts: Date.UTC(2023, 0, 1) + i * 600_000, ms: 200_000, track: `T${i}`, artist: "X", album: "Y", uri: null, flags: 0, platform: "Windows", country: "GB" });
	await saveDataset(b.finish());
}

/** What storage holds for `owner`, as it is. */
async function stored(owner: string): Promise<unknown> {
	const db = await openDB("spotify-stats");
	const record: unknown = await db.get("datasets", owner);
	db.close();
	return record;
}

/** Leaves `owner` a history of a shape this version doesn't know. */
async function damaged(owner: string): Promise<unknown> {
	await seed(`${owner}-whole`, 5);
	const db = await openDB("spotify-stats");
	await db.put("datasets", { ...((await stored(`${owner}-whole`)) as object), owner, version: 2 });
	db.close();
	return stored(owner);
}

const deferred = <T,>() => {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
};

beforeEach(() => {
	useHistory.getState().reset();
	vi.mocked(ep.getRecentlyPlayed).mockReset();
});

describe("overlapping loads, syncs, imports, deletes and sign-outs", () => {
	it("startup load + sync never wipes the saved history", async () => {
		await seed("u1", 1000);
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "new1"), recent(Date.now() - 600_000, "new2")]);
		void useHistory.getState().load("u1"); // in the order AppShell does
		await syncRecentPlays("u1");
		expect((await loadDataset("u1"))?.ts.length).toBe(1002);
		expect(useHistory.getState().dataset?.ts.length).toBe(1002);
	});

	it("a sync that finishes after sign-out can't leak into the next session", async () => {
		await useHistory.getState().load("A");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValue(gate.promise);
		const sync = syncRecentPlays("A");
		useHistory.getState().reset();
		const demo = useHistory.getState().load("demo");
		gate.resolve([recent(Date.now() - 60_000, "secret")]);
		await sync;
		await demo;
		expect(useHistory.getState().owner).toBe("demo");
		expect((await loadDataset("A"))?.ts.length ?? 0).toBe(0);
	});

	it("a sync still in flight for the previous account doesn't hold up the next account's", async () => {
		await useHistory.getState().load("old");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValueOnce(gate.promise);
		const stale = syncRecentPlays("old");
		useHistory.getState().reset();
		await useHistory.getState().load("next");
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValueOnce([recent(Date.now() - 60_000, "first")]);
		expect(await syncRecentPlays("next")).toBe(1);
		gate.resolve([recent(Date.now() - 60_000, "late")]);
		expect(await stale).toBe(0);
		expect((await loadDataset("next"))?.ts.length).toBe(1);
		expect((await loadDataset("old"))?.ts.length ?? 0).toBe(0);
	});

	it("saving now while a sync runs answers with that sync's result, from one request", async () => {
		await useHistory.getState().load("now");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValueOnce(gate.promise);
		const automatic = syncRecentPlays("now");
		const pressed = syncRecentPlays("now");
		gate.resolve([recent(Date.now() - 60_000, "a"), recent(Date.now() - 600_000, "b")]);
		expect(await pressed).toBe(2);
		expect(await automatic).toBe(2);
		expect(ep.getRecentlyPlayed).toHaveBeenCalledTimes(1);
	});

	it("deleting history while a sync is in flight stays deleted", async () => {
		await seed("del", 10);
		await useHistory.getState().load("del");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValueOnce(gate.promise);
		const sync = syncRecentPlays("del");
		await useHistory.getState().clear();
		gate.resolve([recent(Date.now() - 60_000, "late")]);
		expect(await sync).toBe(0);
		expect(useHistory.getState().dataset).toBeNull();
		expect(await loadDataset("del")).toBeNull();
		expect(useSyncStatus.getState()).toMatchObject({ syncing: false, error: null });
		// The next one saves again.
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValueOnce([recent(Date.now() - 60_000, "next")]);
		expect(await syncRecentPlays("del")).toBe(1);
	});

	it("a sync that has its plays while the history is being erased doesn't save them", async () => {
		await seed("erasing", 10);
		await useHistory.getState().load("erasing");
		const deleted = deferred<void>();
		vi.spyOn(storage, "deleteDataset").mockImplementationOnce(async (owner) => {
			await deleted.promise;
			await deleteDataset(owner);
		});
		const erasing = useHistory.getState().clear();
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValueOnce([recent(Date.now() - 60_000, "late")]);
		const sync = syncRecentPlays("erasing");
		await new Promise((r) => setTimeout(r, 20));
		deleted.resolve();
		await erasing;
		expect(await sync).toBe(0);
		expect(await loadDataset("erasing")).toBeNull();
	});

	it("history erased while it's still opening doesn't come back", async () => {
		await seed("slow", 10);
		const stored = (await loadDataset("slow"))!;
		const read = deferred<typeof stored>();
		vi.spyOn(storage, "loadDataset").mockReturnValueOnce(read.promise);
		const opening = useHistory.getState().load("slow");
		const erasing = useHistory.getState().clear();
		await new Promise((r) => setTimeout(r, 20));
		read.resolve(stored);
		await Promise.all([opening, erasing]);
		expect(useHistory.getState()).toMatchObject({ dataset: null, status: "ready" });
	});

	it("a history the browser couldn't read is never overwritten", async () => {
		await seed("web", 20);
		const get = vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(() => {
			throw new DOMException("The operation failed for reasons unrelated to the database itself.", "UnknownError");
		});
		await useHistory.getState().load("web");
		expect(useHistory.getState()).toMatchObject({ dataset: null, storageError: expect.stringContaining("unrelated to the database") });
		await expect(mutate("web", (base) => mergeRecentPlays(base, [recent(Date.now() - 60_000, "new")]).dataset)).rejects.toThrow(/can't be saved/);
		get.mockRestore();
		expect((await loadDataset("web"))?.ts.length).toBe(20);
	});

	it("a history this version can't read is kept, whatever is synced, until it's deleted", async () => {
		const saved = (await damaged("odd"))!;
		await useHistory.getState().load("odd");
		expect(useHistory.getState()).toMatchObject({ dataset: null, unreadable: true, storageError: expect.stringContaining("damaged") });
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "new")]);
		await expect(syncRecentPlays("odd")).rejects.toThrow(/can't be saved/);
		expect(await stored("odd")).toEqual(saved);

		await useHistory.getState().clear();
		expect(useHistory.getState()).toMatchObject({ storageError: null, unreadable: false });
		expect(await syncRecentPlays("odd")).toBe(1);
		expect((await loadDataset("odd"))?.ts.length).toBe(1);
	});

	it("a history that can't be read any more when a play is saved (a newer version in another tab) is kept too", async () => {
		await seed("later", 10);
		await useHistory.getState().load("later");
		const saved = await damaged("later");
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "new")]);
		await expect(syncRecentPlays("later")).rejects.toThrow(/damaged, or a newer version/);
		expect(await stored("later")).toEqual(saved);
	});

	it("the demo's is made again instead", async () => {
		await damaged("demo");
		await useHistory.getState().load("demo");
		expect(useHistory.getState()).toMatchObject({ storageError: null, unreadable: false });
		expect(useHistory.getState().dataset?.ts.length).toBeGreaterThan(1_000);
		expect((await loadDataset("demo"))?.ts.length).toBe(useHistory.getState().dataset?.ts.length);
	});

	it("a tab opened before an import in another tab doesn't undo it when it syncs", async () => {
		await seed("tabs", 10);
		await useHistory.getState().load("tabs");
		// The other tab imports 500 plays into the same browser storage.
		const before = (await loadDataset("tabs"))!;
		const other = new DatasetBuilder(before);
		for (let i = 0; i < 500; i++) other.add({ ts: Date.UTC(2022, 0, 1) + i * 600_000, ms: 200_000, track: `Old${i}`, artist: "X", album: "Y", uri: null, flags: 0, platform: null, country: null });
		await saveDataset(other.finish(), before);

		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "fresh")]);
		await syncRecentPlays("tabs");
		expect((await loadDataset("tabs"))?.ts.length).toBe(511);
		expect(useHistory.getState().dataset?.ts.length).toBe(511);
	});

	it("a tab still opening the history shows what another tab saves meanwhile", async () => {
		await seed("opening", 10);
		const before = (await loadDataset("opening"))!;
		const read = deferred<typeof before>();
		vi.spyOn(storage, "loadDataset").mockReturnValueOnce(read.promise);
		const opening = useHistory.getState().load("opening");
		const other = new DatasetBuilder(before);
		other.add({ ts: Date.UTC(2024, 0, 1), ms: 200_000, track: "Fresh", artist: "X", album: "Y", uri: null, flags: 0, platform: null, country: null });
		await saveDataset(other.finish(), before);
		const tab = new BroadcastChannel("ss.history");
		tab.postMessage("opening");
		await new Promise((r) => setTimeout(r, 20));
		read.resolve(before);
		await opening;
		await vi.waitFor(() => expect(useHistory.getState().dataset?.ts.length).toBe(11));
		tab.close();
	});

	it("history erased in another tab stays erased when this tab syncs", async () => {
		await seed("erased", 10);
		await useHistory.getState().load("erased");
		await deleteDataset("erased");
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "fresh")]);
		await syncRecentPlays("erased");
		expect((await loadDataset("erased"))?.ts.length).toBe(1);
	});

	it("overlapping writes are applied in turn, not lost", async () => {
		await seed("w", 5);
		const add = (name: string, ts: number) =>
			mutate("w", (base) => {
				const b = new DatasetBuilder(base);
				b.add({ ts, ms: 100_000, track: name, artist: "Z", album: "", uri: null, flags: 0, platform: null, country: null });
				return b.finish();
			});
		await Promise.all([add("first", Date.UTC(2024, 0, 1)), add("second", Date.UTC(2024, 0, 2))]);
		expect(useHistory.getState().dataset?.ts.length).toBe(7);
	});
});
