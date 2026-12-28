import { forceCloseDatabase } from "fake-indexeddb";
import { deleteDB, unwrap } from "idb";
import { expect, it, vi } from "vitest";
import { database } from "./database";

it("opens the database again after the browser closed it", async () => {
	const { open } = database("closed", { things: undefined });
	const first = await open();
	await first.put("things", "kept", "a");
	expect(await open()).toBe(first);
	forceCloseDatabase(unwrap(first) as never);
	await vi.waitFor(async () => expect(await (await open()).get("things", "a")).toBe("kept"));
});

it("lets go of a database that is being deleted, and makes a new one", async () => {
	const { open } = database("deleted", { things: { keyPath: "id" } });
	await (await open()).put("things", { id: 1 });
	await deleteDB("deleted");
	expect(await (await open()).getAll("things")).toEqual([]);
});

it("tries again after it couldn't be opened", async () => {
	const { open } = database("refused", { things: undefined });
	const refuse = vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
		throw new DOMException("The operation is insecure.", "SecurityError");
	});
	await expect(open()).rejects.toThrow(/insecure/);
	refuse.mockRestore();
	expect((await open()).name).toBe("refused");
});
