import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Env from "../../lib/env";

/** tips.ts as a Mac's desktop app, or any other build, loads it (IS_MAC is decided once, at start-up). */
async function tipsOn(mac: boolean) {
	vi.resetModules();
	vi.doMock("../../lib/env", async (actual) => ({ ...(await actual<typeof Env>()), IS_MAC: mac }));
	return import("./tips");
}

afterEach(() => {
	vi.doUnmock("../../lib/env");
	vi.resetModules();
});

describe("modifier keys", () => {
	it("are a Mac's symbols and names in the Mac app: ⌥ and Option for Alt", async () => {
		const tips = await tipsOn(true);
		expect(["Control", "Alt", "Meta"].map(tips.keyLabel)).toEqual(["⌃", "⌥", "⌘"]);
		expect(tips.ALT_KEY_NAME).toBe("Option");
	});

	it("are Ctrl and Alt everywhere else", async () => {
		const tips = await tipsOn(false);
		expect(["Control", "Alt", "Meta"].map(tips.keyLabel)).toEqual(["Ctrl", "Alt", "⌘"]);
		expect(tips.ALT_KEY_NAME).toBe("Alt");
	});
});
