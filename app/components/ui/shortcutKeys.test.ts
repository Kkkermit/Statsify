import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Env from "../../lib/env";
import { isSingleKey, workingShortcuts } from "./shortcutKeys";

/** The module as a Mac's desktop app, or any other build, loads it: IS_MAC is decided once, at start-up. */
async function keysOn(mac: boolean) {
	vi.resetModules();
	vi.doMock("../../lib/env", async (actual) => ({ ...(await actual<typeof Env>()), IS_MAC: mac }));
	return import("./shortcutKeys");
}

afterEach(() => {
	vi.doUnmock("../../lib/env");
	vi.resetModules();
});

describe("modifier keys", () => {
	it("are a Mac's symbols and names in the Mac app: ⌥ and Option for Alt", async () => {
		const keys = await keysOn(true);
		expect(["Control", "Alt", "Meta"].map(keys.keyLabel)).toEqual(["⌃", "⌥", "⌘"]);
		expect(keys.ALT_KEY_NAME).toBe("Option");
	});

	it("are Ctrl and Alt everywhere else", async () => {
		const keys = await keysOn(false);
		expect(["Control", "Alt", "Meta"].map(keys.keyLabel)).toEqual(["Ctrl", "Alt", "⌘"]);
		expect(keys.ALT_KEY_NAME).toBe("Alt");
	});
});

describe("single-key shortcuts", () => {
	it("are told from combinations that always work", () => {
		for (const single of ["S", "Space", "?", "[", "/", "Shift+?"]) expect(isSingleKey(single)).toBe(true);
		for (const combo of ["Control+K", "Shift+ArrowRight", "Alt+ArrowUp", "F11", "Escape"]) expect(isSingleKey(combo)).toBe(false);
	});

	it("are left out while they're turned off", () => {
		expect(workingShortcuts("/ Control+K", true)).toBe("/ Control+K");
		expect(workingShortcuts("/ Control+K", false)).toBe("Control+K");
		expect(workingShortcuts("S", false)).toBeUndefined();
		expect(workingShortcuts(undefined, true)).toBeUndefined();
	});
});
