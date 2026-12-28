import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Env from "../lib/env";

// Run the desktop code path, with the Rust side replaced by a fake that keeps the text.
vi.mock("../lib/env", async (orig) => ({ ...(await orig<typeof Env>()), IS_DESKTOP: true }));
const stored = new Map<string, string>();
const calls: string[] = [];
let refuse: string | null = null;
vi.mock("@tauri-apps/api/core", () => ({
	invoke: async (cmd: string, { owner, json }: { owner: string; json?: string }) => {
		calls.push(cmd);
		// As the shell takes a moment, so that two changes could cross.
		await new Promise((resolve) => setTimeout(resolve, 1));
		if (refuse) throw refuse;
		if (cmd === "account_data_load") return stored.get(owner) ?? null;
		if (cmd === "account_data_save") stored.set(owner, json!);
		else if (cmd === "account_data_delete") stored.delete(owner);
		else throw new Error(`unexpected ${cmd}`);
		return null;
	},
}));

const { clearDevlog, getDevlog } = await import("../lib/devlog");
const { openAccountData, keepParts, removeParts, useAccountData } = await import("./store");

const FOUND = {
	searches: { searches: [{ at: Date.UTC(2024, 0, 1), query: "a very private search 😀\ud83d", opened: [] }] },
	interests: { interests: ["Coffee"] },
};

beforeEach(() => {
	useAccountData.setState({ owner: null, data: null, status: "idle", error: null });
	stored.clear();
	calls.length = 0;
	refuse = null;
	clearDevlog();
});

describe("what is kept, in the desktop's database", () => {
	it("is saved as it was found, changed one step at a time, and deleted with its last part", async () => {
		await Promise.all([keepParts("me", FOUND, ["searches"]), keepParts("me", FOUND, ["interests"])]);
		useAccountData.setState({ owner: null, data: null, status: "idle", error: null });
		await openAccountData("me");
		expect(useAccountData.getState().data!.parts).toEqual(FOUND);
		await Promise.all([removeParts("me", ["searches"]), removeParts("me", ["interests"])]);
		expect(stored.size).toBe(0);
		expect(calls.at(-1)).toBe("account_data_delete");
	});

	it("never shows its contents in the developer log", async () => {
		await keepParts("me", FOUND, ["searches"]);
		await openAccountData("me", true);
		const log = JSON.stringify(getDevlog());
		expect(log).toContain("account_data_save");
		expect(log).toContain("account_data_load");
		expect(log).toMatch(/\[\d+ characters\]/);
		expect(log).not.toContain("private search");
	});

	it("counts as none when damaged, so it can be kept again", async () => {
		stored.set("me", '{"version":1,"owner":"me","parts":');
		await openAccountData("me");
		expect(useAccountData.getState()).toMatchObject({ data: null, error: null });
		await keepParts("me", FOUND, ["interests"]);
		expect(JSON.parse(stored.get("me")!)).toMatchObject({ owner: "me", parts: { interests: FOUND.interests } });
	});

	it("passes on why the database refuses, and the next change goes on", async () => {
		refuse = "The disk is full (database or disk is full).";
		await expect(keepParts("me", FOUND, ["interests"])).rejects.toThrow(refuse);
		await openAccountData("me", true);
		expect(useAccountData.getState().error).toBe(refuse);
		refuse = null;
		await keepParts("me", FOUND, ["interests"]);
		expect(stored.size).toBe(1);
	});
});
