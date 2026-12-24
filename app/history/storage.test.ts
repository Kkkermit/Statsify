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
