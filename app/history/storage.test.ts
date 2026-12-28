import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
	vi.doUnmock("./sqlite");
	vi.resetModules();
});

it("never fetches the desktop database's code in the browser", async () => {
	const fetched = vi.fn();
	vi.doMock("./sqlite", () => {
		fetched();
		return {};
	});
	const { deleteDataset, loadDataset, storageInfo } = await import("./storage");
	expect(await loadDataset("someone")).toBeNull();
	await deleteDataset("someone");
	expect(await storageInfo()).toBeNull();
	expect(fetched).not.toHaveBeenCalled();
});

it("says there is no room for more plays, and keeps those it had", async () => {
	const { loadDataset, saveDataset } = await import("./storage");
	const { emptyDataset } = await import("./dataset");
	const kept = emptyDataset("full");
	await saveDataset(kept);
	const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
		throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
	});
	await expect(saveDataset({ ...kept, updatedAt: kept.updatedAt + 1 }, kept)).rejects.toThrow(
		/no room left to keep this/,
	);
	put.mockImplementation(() => {
		throw new DOMException("The serialized keys and/or value are too large (size=9, max=8)", "UnknownError");
	});
	await expect(saveDataset({ ...kept, updatedAt: kept.updatedAt + 1 }, kept)).rejects.toThrow(
		/more than a browser can keep/,
	);
	put.mockRestore();
	expect((await loadDataset("full"))?.updatedAt).toBe(kept.updatedAt);
});
