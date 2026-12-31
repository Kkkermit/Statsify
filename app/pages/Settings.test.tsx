import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShortcutsDialog } from "../components/layout/ShortcutsDialog";
import { settingHash, settingsIndex } from "../components/settings/settingsIndex";
import { LikeButton } from "../components/library/LibraryActions";
import { renderWithProviders } from "../components/testUtils";
import { useHistory } from "../history/store";
import { useToasts } from "../lib/notify";
import type * as Platform from "../lib/platform";
import { useShelfStore } from "../library/shelf";
import { useColors } from "../settings/colors";
import { HOME, setStart } from "../settings/start";
import { useSettings } from "../settings/store";
import { enterDemo, signOut, useAuth } from "../spotify/auth";
import { getSavedTracks } from "../spotify/endpoints";
import { queryClient } from "../spotify/queries";
import Settings from "./Settings";

/** The build the page thinks it's in. */
const build = vi.hoisted(() => ({ desktop: false, mac: false, materials: false }));
vi.mock("../lib/platform", async (importOriginal) => {
	const actual = await importOriginal<typeof Platform>();
	return {
		...actual,
		get IS_DESKTOP() {
			return build.desktop;
		},
		get IS_MAC() {
			return build.mac;
		},
		windowMaterialsAvailable: () => build.materials,
	};
});

beforeEach(() => enterDemo());
afterEach(() => {
	signOut();
	build.desktop = false;
	build.mac = false;
	build.materials = false;
});

describe("Settings", () => {
	it("names every group after its heading, including titles with spaces and symbols", async () => {
		renderWithProviders(<Settings />);
		for (const name of ["Appearance", "Motion & performance", "Stats & playback", "Lyrics", "Account", "Data & about"]) {
			expect(await screen.findByRole("region", { name })).toBeInTheDocument();
		}
	});

	it.each([
		["the browser", {}],
		["Windows", { desktop: true, materials: true }],
		["a Mac", { desktop: true, mac: true }],
	])("has every setting in the search's index by the name it goes by, in %s", (_, on) => {
		Object.assign(build, on);
		const { container } = renderWithProviders(<Settings />);
		const text = (selector: string) => Array.from(container.querySelectorAll(selector), (el) => el.textContent ?? "");
		const indexed = settingsIndex().map((s) => s.name);
		const names = text("h2, p, label");
		expect(indexed.filter((name) => !names.includes(name))).toEqual([]);
		// The other way round, a new setting has to be findable. These two go by their group's name.
		const rows = text("p.font-medium, label.font-medium").filter((name) => !["Demo mode", "Statsify"].includes(name));
		expect(rows.filter((name) => !indexed.includes(name))).toEqual([]);
		expect(new Set(indexed.map(settingHash)).size).toBe(indexed.length);
	});

	it("asks for a Client ID rather than calling an empty field wrong", async () => {
		const user = userEvent.setup();
		renderWithProviders(<Settings />);
		const field = screen.getByLabelText("Spotify Client ID");
		const save = within(field.closest("form") as HTMLElement).getByRole("button", { name: "Save" });
		await user.click(save);
		expect(field).toHaveAccessibleDescription(/Paste a Client ID here first/);
		await user.type(field, "not-an-id");
		await user.click(save);
		expect(field).toHaveAccessibleDescription(/doesn't look right/);
	});

	it("names every single-key shortcut that its switch turns off", () => {
		const { unmount } = renderWithProviders(<ShortcutsDialog open onClose={() => undefined} />);
		const keys = screen.getAllByText(/^\S$/, { selector: "kbd" }).map((el) => el.textContent ?? "");
		unmount();
		renderWithProviders(<Settings />);
		const text = screen.getByText(/^Space to play or pause/).textContent ?? "";
		const named = text.slice(0, text.indexOf(" Turn them off")).split(/[ ,.]+/);
		// K goes with Ctrl.
		expect(keys.filter((key) => key !== "K" && !named.includes(key) && !"→←".includes(key))).toEqual([]);
	});

	it("keeps the slider controls reachable by their names", () => {
		renderWithProviders(<Settings />);
		expect(screen.getByRole("slider", { name: "How see-through" })).toBeDisabled();
		expect(screen.getByRole("slider", { name: "Interface size" })).toBeInTheDocument();
		expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
	});

	it("names the folder Statsify opens on as it's called now, and none once it has been deleted", () => {
		const folders = (list: { id: string; name: string; playlists: string[] }[]) =>
			useShelfStore.setState({ byAccount: { demo: { pins: [], folders: list, labels: {} } } });
		folders([{ id: "f1", name: "Sunset", playlists: [] }]);
		setStart({ kind: "folder", id: "f1", name: "Night", account: "demo" });
		renderWithProviders(<Settings />);
		const openOn = screen.getByRole("combobox", { name: "Open on" });
		expect(openOn).toHaveDisplayValue("Folder: Sunset");
		act(() => folders([]));
		expect(openOn).toHaveDisplayValue("Overview");
		// Another account's playlist: this one opens on the Overview, and doesn't read its name.
		act(() => setStart({ kind: "playlist", id: "p1", name: "Theirs", account: "user:someone" }));
		expect(openOn).toHaveDisplayValue("Overview");
		expect(screen.queryByRole("option", { name: /Theirs/ })).not.toBeInTheDocument();
		act(() => setStart(HOME));
	});

	it("describes See-through for the build it's in: materials only on Windows", () => {
		const toggle = () => screen.getByRole("switch", { name: "See-through" });
		const { unmount } = renderWithProviders(<Settings />);
		expect(toggle()).toHaveAccessibleDescription("Let a soft glow from your current track's artwork show through.");
		unmount();

		build.desktop = true;
		const mac = renderWithProviders(<Settings />);
		expect(toggle()).toHaveAccessibleDescription("Let your desktop show through the window.");
		expect(screen.queryByRole("radiogroup", { name: "Window material" })).not.toBeInTheDocument();
		mac.unmount();

		build.materials = true;
		renderWithProviders(<Settings />);
		expect(toggle()).toHaveAccessibleDescription(/window material below\.$/);
		expect(screen.getByRole("radiogroup", { name: "Window material" })).toBeInTheDocument();
	});

	it("says why what depends on See-through is off, until it's on", () => {
		renderWithProviders(<Settings />);
		const switches = ["Frosted glass blur", "Album colours when see-through"].map((name) => screen.getByRole("switch", { name }));
		for (const control of switches) expect(control).toHaveAccessibleDescription(/^Turn on See-through first\./);
		expect(screen.getAllByText(/^Turn on See-through first\./)).toHaveLength(3);
		act(() => useSettings.getState().set("transparency", true));
		expect(screen.queryByText(/Turn on See-through first/)).not.toBeInTheDocument();
		for (const control of switches) expect(control).toBeEnabled();
		act(() => useSettings.getState().set("transparency", false));
	});

	it("resets the appearance, interface size included, with Undo", async () => {
		const user = userEvent.setup();
		renderWithProviders(<Settings />);
		const chosen = { theme: "forest", accent: "custom", accentColor: "#ff0000", transparency: true, transparencyLevel: 80, uiScale: 1.25 } as const;
		act(() => {
			useSettings.setState(chosen);
			useColors.setState({ tint: "album" });
		});
		const row = screen.getByText("Reset appearance").closest<HTMLElement>("div.flex")!;
		await user.click(within(row).getByRole("button", { name: "Reset" }));
		expect(useSettings.getState()).toMatchObject({ theme: "midnight", accent: "lime", transparency: false, uiScale: 1 });
		expect(useColors.getState().tint).toBe("off");
		const { title, action } = useToasts.getState().toasts.at(-1)!;
		expect([title, action?.label]).toEqual(["Appearance reset", "Undo"]);
		act(() => action!.run());
		expect(useSettings.getState()).toMatchObject(chosen);
		expect(useColors.getState().tint).toBe("album");
		act(() => {
			useSettings.getState().reset();
			useColors.getState().reset();
			useToasts.setState({ toasts: [] });
		});
	});

	it("calls the tray the menu bar on a Mac, where the Dock brings the window back too", () => {
		const { unmount } = renderWithProviders(<Settings />);
		expect(screen.queryByRole("switch", { name: /Keep running/ })).not.toBeInTheDocument();
		unmount();

		build.desktop = true;
		const windows = renderWithProviders(<Settings />);
		expect(screen.getByRole("switch", { name: "Keep running in the tray" })).toBeInTheDocument();
		windows.unmount();

		build.mac = true;
		renderWithProviders(<Settings />);
		expect(screen.getByRole("switch", { name: "Keep running in the menu bar" })).toHaveAccessibleDescription(/the Dock icon or the menu bar icon brings it back/);
		expect(screen.queryByRole("switch", { name: "Keep running in the tray" })).not.toBeInTheDocument();
	});

	it("says so when erasing fails after its window was closed, which no longer offers to cancel", async () => {
		const user = userEvent.setup();
		useAuth.setState({ status: "signed-in" });
		let fail: (reason: Error) => void = () => undefined;
		useHistory.setState({ owner: "me" });
		const clear = vi.spyOn(useHistory.getState(), "clear").mockReturnValue(new Promise((_, reject) => (fail = reject)));
		renderWithProviders(<Settings />);
		await user.click(screen.getByRole("button", { name: "Sign out and erase data" }));
		const dialog = screen.getByRole("dialog", { name: "Sign out and erase local data?" });
		await user.click(within(dialog).getByRole("button", { name: "Erase and sign out" }));
		expect(within(dialog).queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
		await user.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!);
		await waitFor(() => expect(clear).toHaveBeenCalled());
		await act(async () => fail(new Error("The database is locked.")));
		await waitFor(() =>
			expect(useToasts.getState().toasts).toMatchObject([
				{ title: "Couldn't erase your data", description: "The database is locked." },
			]),
		);
		expect(useAuth.getState().status).toBe("signed-in");
	});

	it("clears the cache without unhooking what is on screen: the player bar's heart still unlikes a liked song", async () => {
		const user = userEvent.setup();
		const { items } = await getSavedTracks();
		renderWithProviders(
			<>
				<Settings />
				<LikeButton track={items[0].track} />
			</>,
			{ client: queryClient },
		);
		const heart = screen.getByRole("button", { name: "Like" });
		await waitFor(() => expect(heart).toHaveAttribute("aria-pressed", "true"));
		await user.click(screen.getByRole("button", { name: "Clear cache" }));
		await user.click(heart);
		await waitFor(() => expect(heart).toHaveAttribute("aria-pressed", "false"));
	});
});
