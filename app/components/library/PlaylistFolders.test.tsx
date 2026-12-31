import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useToasts } from "../../lib/notify";
import { MAX_FOLDERS, NO_ACCOUNT, useShelfStore } from "../../library/shelf";
import { usePinToggle } from "../../library/usePinToggle";
import { enterDemo, signOut, useAuth } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { AddToFolderDialog, FolderNameDialog } from "./PlaylistFolders";

beforeEach(() => enterDemo());
afterEach(() => {
	act(() => {
		signOut();
		useToasts.setState({ toasts: [] });
		useShelfStore.setState({ byAccount: {} });
	});
	vi.unstubAllGlobals();
});

const playlist = { id: "p1", name: "Road trip", images: [] };
const lastToast = () => useToasts.getState().toasts.at(-1);

function PinButton() {
	const togglePin = usePinToggle();
	return <button onClick={() => togglePin({ kind: "playlist", playlist })}>Pin</button>;
}

it("says that there's no room for another folder, and keeps the name typed", async () => {
	for (let i = 0; i < MAX_FOLDERS; i++) useShelfStore.getState().createFolder("demo", `Folder ${i}`);
	const user = userEvent.setup();
	const onClose = vi.fn();
	const { unmount } = renderWithProviders(<FolderNameDialog open onClose={onClose} />);
	await user.type(screen.getByRole("textbox", { name: "Folder name" }), "One more{Enter}");
	expect(lastToast()).toMatchObject({
		title: "Couldn't create the folder",
		description: expect.stringContaining("You have 50 folders"),
	});
	expect(onClose).not.toHaveBeenCalled();
	unmount();

	act(() => useToasts.setState({ toasts: [] }));
	renderWithProviders(<AddToFolderDialog playlist={playlist} open onClose={onClose} />);
	await user.click(screen.getByRole("button", { name: "New folder" }));
	await user.type(screen.getByRole("textbox", { name: "Folder name" }), "One more{Enter}");
	expect(lastToast()?.title).toBe("Couldn't create the folder");
	expect(screen.getByRole("textbox", { name: "Folder name" })).toHaveValue("One more");
});

it("says so when Spotify hasn't said whose folders and pins these are", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response("{}", { status: 403 })),
	);
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
	});
	const user = userEvent.setup();
	const { unmount } = renderWithProviders(<AddToFolderDialog playlist={playlist} open onClose={() => {}} />);
	await user.type(screen.getByRole("textbox", { name: "Folder name" }), "Chill{Enter}");
	expect(lastToast()).toMatchObject({ title: "Couldn't create the folder", description: NO_ACCOUNT });
	unmount();

	renderWithProviders(<PinButton />);
	await user.click(screen.getByRole("button", { name: "Pin" }));
	expect(lastToast()).toMatchObject({ title: "Couldn't pin Road trip", description: NO_ACCOUNT });
});
