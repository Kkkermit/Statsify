import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useToasts } from "../../lib/notify";
import { enterDemo, signOut } from "../../spotify/auth";
import * as endpoints from "../../spotify/endpoints";
import { renderWithProviders } from "../testUtils";
import { InstantPlaylist } from "./InstantPlaylist";

beforeEach(() => enterDemo());
afterEach(() => {
	act(() => {
		signOut();
		useToasts.setState({ toasts: [] });
	});
	vi.restoreAllMocks();
});

const list = (name: string) => (
	<InstantPlaylist title="Top songs" playlistName={name} uris={["spotify:track:demo1", "spotify:track:demo2"]} />
);
const save = () => screen.getByRole("button", { name: /^Save to Spotify/ });
const lastToast = () => useToasts.getState().toasts.at(-1);

it("doesn't read Play as part of the list's name", () => {
	renderWithProviders(<InstantPlaylist title="Never played" playlistName="Never played" uris={["spotify:track:demo1"]} />);
	expect(screen.getByRole("button", { name: "Play: never played" })).toBeEnabled();
});

it("saves a list once: pressed again it says so, and makes a second only when asked to", async () => {
	const create = vi.spyOn(endpoints, "createPlaylist");
	const user = userEvent.setup();
	const { unmount } = renderWithProviders(list("Top songs"));
	await user.click(save());
	await waitFor(() => expect(lastToast()?.title).toBe("Saved “Top songs” to your Spotify"));
	unmount();
	renderWithProviders(list("Top songs"));
	await user.click(await screen.findByRole("button", { name: /^Save to Spotify/ }));
	expect(lastToast()?.title).toBe("“Top songs” is already saved");
	expect(create).toHaveBeenCalledTimes(1);

	act(() => lastToast()?.action?.run());
	await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
});

it("saves it again in another session, whose account doesn't have it", async () => {
	const create = vi.spyOn(endpoints, "createPlaylist");
	const user = userEvent.setup();
	const { unmount } = renderWithProviders(list("Top artists"));
	await user.click(save());
	await waitFor(() => expect(lastToast()?.title).toMatch(/^Saved/));
	unmount();
	act(() => {
		signOut();
		enterDemo();
	});
	renderWithProviders(list("Top artists"));
	await user.click(save());
	await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
});
