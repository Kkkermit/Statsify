import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useSettings } from "../../settings/store";
import { NAV } from "./nav";
import { ShortcutsDialog } from "./ShortcutsDialog";

describe("ShortcutsDialog", () => {
	afterEach(() => useSettings.getState().set("singleKeyShortcuts", true));

	const row = (what: string) => screen.getByText(what, { selector: "dt" }).closest("div") as HTMLElement;

	it("lists every key while single-key shortcuts are on", () => {
		render(<ShortcutsDialog open onClose={() => undefined} />);
		expect(row("Play / pause")).toHaveTextContent("Space");
		expect(row("Search")).toHaveTextContent("/ or CtrlK");
	});

	it("says which shortcuts are off while single-key ones are, and keeps those that still work", () => {
		useSettings.getState().set("singleKeyShortcuts", false);
		render(<ShortcutsDialog open onClose={() => undefined} />);
		expect(row("Play / pause")).toHaveTextContent(/Off$/);
		expect(row("Play / pause")).not.toHaveTextContent("Space");
		expect(row("Show this list")).toHaveTextContent(/Off$/);
		// Ctrl + K still searches; "/" doesn't.
		expect(row("Search")).toHaveTextContent(/CtrlK$/);
		expect(row("Search")).not.toHaveTextContent("/");
		expect(row("Next track")).toHaveTextContent("Shift→");
	});

	it("names the pages the G keys open as the sidebar does", () => {
		render(<ShortcutsDialog open onClose={() => undefined} />);
		const pages = NAV.filter((item) => item.keys?.startsWith("G ")).map((item) => item.label);
		expect(screen.getByText(`Go to ${pages.join(", ")}`)).toBeInTheDocument();
	});
});
