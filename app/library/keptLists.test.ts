import { afterEach, describe, expect, it, vi } from "vitest";
import { closeLibraryCacheForTests, readList, saveList } from "./cache";
import { clearLibraryCacheIfAny, LIBRARY_DB } from "./keptLists";

const names = async () => (await indexedDB.databases()).map((d) => d.name);

afterEach(async () => {
	await closeLibraryCacheForTests();
	await new Promise((done) => {
		const deleting = indexedDB.deleteDatabase(LIBRARY_DB);
		deleting.onsuccess = deleting.onerror = deleting.onblocked = done;
	});
});

describe("clearLibraryCacheIfAny", () => {
	it("makes no database where none was kept", async () => {
		await clearLibraryCacheIfAny();
		expect(await names()).not.toContain(LIBRARY_DB);
	});

	it("fetches none of the cache's code to find nothing was kept (the demo's and the landing page's start-up)", async () => {
		vi.resetModules();
		const fetched = vi.fn();
		vi.doMock("./cache", () => {
			fetched();
			return {};
		});
		try {
			const kept = await import("./keptLists");
			await kept.clearLibraryCacheIfAny();
			expect(fetched).not.toHaveBeenCalled();
		} finally {
			vi.doUnmock("./cache");
			vi.resetModules();
		}
	});

	it("empties what was kept", async () => {
		await saveList("me", "liked", { version: null, total: 0, items: [], playlist: null });
		expect(await names()).toContain(LIBRARY_DB);
		await clearLibraryCacheIfAny();
		expect(await readList("me", "liked")).toBeUndefined();
	});

	it("empties it too when the browser can't list its databases", async () => {
		await saveList("me", "liked", { version: null, total: 0, items: [], playlist: null });
		vi.spyOn(indexedDB, "databases").mockRejectedValue(new DOMException("blocked", "SecurityError"));
		await clearLibraryCacheIfAny();
		vi.restoreAllMocks();
		expect(await readList("me", "liked")).toBeUndefined();
	});
});
