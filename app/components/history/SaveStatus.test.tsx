import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyDataset } from "../../history/dataset";
import { useHistory } from "../../history/store";
import type * as Sync from "../../history/sync";
import { resetSyncStatus, syncRecentPlays, useSyncStatus } from "../../history/sync";
import type * as Storage from "../../history/storage";
import { storageInfo } from "../../history/storage";
import { useToasts } from "../../lib/notify";
import { SpotifyError } from "../../spotify/client";
import { renderWithProviders } from "../testUtils";
import { SaveStatus } from "./SaveStatus";

vi.mock("../../history/sync", async (importOriginal) => ({
	...(await importOriginal<typeof Sync>()),
	syncRecentPlays: vi.fn(),
}));

vi.mock("../../history/storage", async (importOriginal) => ({
	...(await importOriginal<typeof Storage>()),
	storageInfo: vi.fn(async () => null),
}));

const RATE_LIMITED = new SpotifyError("API rate limit exceeded", 429, "rate_limited");
const NOT_REGISTERED = new SpotifyError(
	"Check settings on developer.spotify.com/dashboard, the user may not be registered.",
	403,
	"forbidden",
);

beforeEach(() => {
	useHistory.setState({ owner: "me", status: "ready", dataset: emptyDataset("me"), storageError: null });
});
afterEach(() => {
	useHistory.getState().reset();
	resetSyncStatus();
	useToasts.setState({ toasts: [] });
});

describe("<SaveStatus />", () => {
	it("says why new plays weren't saved in plain words, not Spotify's", () => {
		useSyncStatus.setState({ error: RATE_LIMITED, saveFailed: false });
		const { unmount } = renderWithProviders(<SaveStatus />);
		expect(screen.getByRole("status")).toHaveTextContent("New plays weren't saved: Spotify asked us to slow down.");
		expect(screen.getByRole("status")).not.toHaveTextContent(/rate limit/i);
		unmount();

		useSyncStatus.setState({ error: new SpotifyError("Failed to fetch", 0, "network"), saveFailed: false });
		renderWithProviders(<SaveStatus />);
		expect(screen.getByRole("status")).toHaveTextContent("Couldn't reach Spotify to save new plays.");
	});

	it("counts one play as one play", async () => {
		vi.mocked(storageInfo).mockResolvedValueOnce({ path: "/home/me/listening-history.sqlite3", bytes: 4096, plays: 1, songs: 1 });
		renderWithProviders(<SaveStatus />);
		expect(await screen.findByText(/^Saved on this PC in/)).toHaveTextContent("· 1 play · 4 KB");
	});

	it("keeps the reason a save failed on this device", () => {
		useSyncStatus.setState({ error: new Error("The disk is full."), saveFailed: true });
		renderWithProviders(<SaveStatus />);
		expect(screen.getByRole("status")).toHaveTextContent("Couldn't save new plays: The disk is full.");
	});

	it("explains a refused Save new plays now in the app's words", async () => {
		const user = userEvent.setup();
		vi.mocked(syncRecentPlays).mockImplementation(() => {
			useSyncStatus.setState({ error: NOT_REGISTERED, saveFailed: false });
			return Promise.reject(NOT_REGISTERED);
		});
		renderWithProviders(<SaveStatus />);
		await user.click(screen.getByRole("button", { name: "Save new plays now" }));
		const [shown] = useToasts.getState().toasts;
		expect(shown).toMatchObject({ title: "Your Spotify account isn't on this app's list yet", tone: "error" });
		expect(shown.description).toMatch(/User Management/);
		expect(shown.description).not.toContain("developer.spotify.com");
	});

	it("says a save on this device failed, with its reason", async () => {
		const user = userEvent.setup();
		const full = new Error("The disk is full.");
		vi.mocked(syncRecentPlays).mockImplementation(() => {
			useSyncStatus.setState({ error: full, saveFailed: true });
			return Promise.reject(full);
		});
		renderWithProviders(<SaveStatus />);
		await user.click(screen.getByRole("button", { name: "Save new plays now" }));
		expect(useToasts.getState().toasts[0]).toMatchObject({
			title: "Couldn't save new plays",
			description: "The disk is full.",
			tone: "error",
		});
	});
});
