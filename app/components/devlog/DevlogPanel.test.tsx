import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDevlog, devlog, log, logCall, useDevlogUI } from "../../lib/devlog";
import { DevlogPanel } from "./DevlogPanel";

beforeEach(() => {
	clearDevlog();
	useDevlogUI.setState({ open: true, tab: "all" });
});
afterEach(() => act(() => useDevlogUI.setState({ open: false, tab: "all" })));

const list = () => screen.getByRole("list", { name: "Log entries" });
const rows = () => within(list()).getAllByRole("button", { expanded: false });
const row = (name: RegExp) => within(list()).getByRole("button", { name });

describe("the developer log's panel", () => {
	it("holds still while an entry is open, counts what arrives, and goes back to the newest", async () => {
		const user = userEvent.setup();
		devlog.info("test", "first");
		render(<DevlogPanel />);
		await user.click(row(/first/));
		expect(row(/first/)).toHaveAttribute("aria-expanded", "true");
		act(() => void devlog.info("test", "second"));
		const newer = await screen.findByRole("button", { name: "1 new" });
		expect(within(list()).queryByText("second")).toBeNull();
		await user.click(newer);
		expect(rows().map((r) => r.textContent)).toEqual([
			expect.stringContaining("second"),
			expect.stringContaining("first"),
		]);
		expect(screen.queryByRole("button", { name: /new$/ })).toBeNull();
	});

	it("holds exactly the rows on screen, so the one pressed doesn't move before the button is let go", () => {
		devlog.info("test", "first");
		render(<DevlogPanel />);
		// Recorded, but not drawn yet: the panel follows the log a few times a second. Nothing here waits, so
		// it can't be drawn before the click.
		act(() => void devlog.info("test", "second"));
		fireEvent.click(row(/first/));
		expect(within(list()).queryByText("second")).toBeNull();
		expect(row(/first/)).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByRole("button", { name: "1 new" })).toBeInTheDocument();
	});

	it("never shows what it held once the log is cleared: another account may be next", async () => {
		const user = userEvent.setup();
		devlog.info("test", "Secret diary playlist");
		render(<DevlogPanel />);
		await user.click(screen.getByRole("button", { name: "Pause" }));
		expect(screen.getByText("Secret diary playlist")).toBeInTheDocument();
		act(() => clearDevlog());
		await waitFor(() => expect(screen.queryByText("Secret diary playlist")).toBeNull());
		act(() => useDevlogUI.setState({ open: false }));
		act(() => useDevlogUI.setState({ open: true }));
		expect(screen.queryByText("Secret diary playlist")).toBeNull();
	});

	it("shows how a request it holds ended", async () => {
		const user = userEvent.setup();
		const end = logCall({ kind: "ipc", source: "desktop", message: "history_load", method: "history_load" });
		render(<DevlogPanel />);
		await user.click(screen.getByRole("button", { name: "Pause" }));
		expect(row(/waiting/)).toBeInTheDocument();
		act(() => end({ message: "history_load → locked", status: "error", ok: false }));
		expect(await within(list()).findByText("history_load → locked")).toBeInTheDocument();
	});

	it("is one tab stop, with the arrow keys, Home and End between entries", async () => {
		const user = userEvent.setup();
		for (const message of ["one", "two", "three"]) devlog.info("test", message);
		render(<DevlogPanel />);
		expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
		act(() => rows()[0].focus());
		await user.keyboard("{ArrowDown}");
		expect(rows()[1]).toHaveFocus();
		expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
		await user.keyboard("{End}");
		expect(rows()[2]).toHaveFocus();
		await user.keyboard("{ArrowDown}{Home}");
		expect(rows()[0]).toHaveFocus();
		await user.keyboard("{Enter}");
		expect(row(/three/)).toHaveAttribute("aria-expanded", "true");
	});

	it("says how many match a filter, once it changes and not for each new entry", async () => {
		const user = userEvent.setup();
		devlog.info("player", "Playing");
		devlog.info("player", "Paused");
		devlog.info("history", "Loaded");
		render(<DevlogPanel />);
		await user.type(screen.getByRole("searchbox", { name: "Filter the log" }), "player -paused");
		expect(rows()).toHaveLength(1);
		const status = screen.getByRole("status");
		await waitFor(() => expect(status).toHaveTextContent("1 of 3 entries, newest first"));
		act(() => void devlog.info("player", "Playing on"));
		await waitFor(() => expect(rows()).toHaveLength(2));
		expect(status).toHaveTextContent("1 of 3 entries, newest first");
	});

	it("cuts a long answer short until asked for all of it", async () => {
		const user = userEvent.setup();
		log({
			kind: "api",
			source: "spotify",
			message: "GET /x → 200",
			status: 200,
			ok: true,
			data: { response: { body: { items: Array.from({ length: 25 }, (_, i) => `line ${i}`) } } },
		});
		render(<DevlogPanel />);
		await user.click(row(/GET/));
		expect(screen.queryByText(/line 24/)).toBeNull();
		await user.click(screen.getByRole("button", { name: /^Show all \d+ lines$/ }));
		expect(screen.getByText(/line 24/)).toBeInTheDocument();
	});

	it("exports the entries with the system info and a summary of the problems", async () => {
		const user = userEvent.setup();
		const blobs: Blob[] = [];
		vi.stubGlobal(
			"URL",
			Object.assign(URL, { createObjectURL: (b: Blob) => (blobs.push(b), "blob:x"), revokeObjectURL: () => undefined }),
		);
		vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
		devlog.error("test", "Broken");
		devlog.info("test", "fine");
		devlog.error("test", "Broken");
		render(<DevlogPanel />);
		await user.click(screen.getByRole("button", { name: "Export" }));
		await waitFor(() => expect(blobs).toHaveLength(1));
		const text = await new Promise<string>((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.readAsText(blobs[0]);
		});
		const exported = JSON.parse(text) as { system: Record<string, string>; problems: string[]; entries: unknown[] };
		expect(exported.system["App version"]).toBeTruthy();
		expect(exported.problems).toEqual([expect.stringMatching(/ERROR test: Broken \(2 times until /)]);
		expect(exported.entries).toHaveLength(3);
		vi.unstubAllGlobals();
	});
});
