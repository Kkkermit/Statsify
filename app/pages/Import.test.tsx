import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoAccountData } from "../accountData/demo";
import type * as Storage from "../accountData/storage";
import { loadAccountData, updateAccountData } from "../accountData/storage";
import type { AccountData, FoundData, PartId } from "../accountData/types";
import { renderWithProviders } from "../components/testUtils";
import { useImportJob } from "../history/importJob";
import { emptyResult } from "../history/parse";
import { useHistory } from "../history/store";
import { useToasts } from "../lib/notify";
import { enterDemo, signOut } from "../spotify/auth";
import Import from "./Import";

vi.mock("../accountData/storage", async (importOriginal) => {
	const actual = await importOriginal<typeof Storage>();
	return {
		...actual,
		loadAccountData: vi.fn(actual.loadAccountData),
		updateAccountData: vi.fn(actual.updateAccountData),
	};
});

const DAY = Date.UTC(2026, 2, 3, 12);
const sample = demoAccountData().parts;
const pick = (...ids: PartId[]): FoundData["parts"] => Object.fromEntries(ids.map((id) => [id, sample[id]]));

/** Kept for the demo account before the page opens, as if from an export on 3 March 2026. */
const keep = (...ids: PartId[]) =>
	updateAccountData("demo", (): AccountData => ({
		version: 1,
		owner: "demo",
		parts: pick(...ids),
		importedAt: Object.fromEntries(ids.map((id) => [id, DAY])),
	}));

/** The page after an import that found `ids` (and imported plays, unless `plays` is false). */
async function openAfterImport(found: Partial<FoundData>, plays = true) {
	const user = userEvent.setup();
	renderWithProviders(<Import />, { route: "/import" });
	await screen.findByRole("button", { name: "Choose files" });
	act(() =>
		useImportJob.setState({
			owner: "demo",
			results: plays ? [{ ...emptyResult("StreamingHistory_music_0.json"), kind: "account", added: 3 }] : [],
			found: { parts: {}, leftAlone: [], unread: [], ...found },
		}),
	);
	return user;
}

const offer = (name = "Also in your export") => screen.findByRole("region", { name });
const keptCard = () => screen.findByRole("region", { name: "Kept from your export" });

beforeEach(async () => {
	enterDemo();
	await keep();
	vi.mocked(updateAccountData).mockClear();
});
afterEach(() => {
	act(() => {
		signOut();
		useHistory.getState().reset();
		useToasts.setState({ toasts: [] });
	});
});

it("offers each part with what it holds, keeps the ticked ones and leads to them", async () => {
	await keep("library", "searches");
	const user = await openAfterImport({ parts: pick("library", "searches", "interests", "profile") });
	const card = await offer();
	const parts = within(card).getAllByRole("checkbox");
	expect(parts.map((p) => p.getAttribute("aria-checked") ?? (p as HTMLInputElement).checked)).toEqual([
		true,
		true,
		true,
		true,
	]);
	const library = within(card).getByRole("checkbox", { name: "Saved library" });
	expect(library).toHaveAccessibleDescription(/\d+ songs, \d+ albums, .*3 hidden songs, 2 hidden artists/);
	await waitFor(() => expect(library).toHaveAccessibleDescription(/Replaces what you kept on Mar 3, 2026\.$/));
	expect(within(card).getByRole("checkbox", { name: "Searches" })).toHaveAccessibleDescription(
		/^640 searches .* Kept on this device only\. Adds to what you kept on Mar 3, 2026\.$/,
	);
	expect(within(card).getByRole("checkbox", { name: "Ad interests" })).toHaveAccessibleDescription(
		/^12 interests .* Kept on this device only\.$/,
	);
	expect(within(card).getByRole("checkbox", { name: "Join date & followers" })).toHaveAccessibleDescription(
		/^Joined Mar 12, 2014, 128 followers, 41 following, 1 blocked/,
	);

	// Ad interests replace too, but none are kept yet.
	expect(card).toHaveTextContent(
		"Keeping Saved library replaces what you kept before. If this export is the older one, untick it.",
	);

	await user.click(within(card).getByRole("button", { name: "Untick all" }));
	expect(within(card).getByRole("button", { name: "Keep 0 parts" })).toBeDisabled();
	await user.click(within(card).getByRole("button", { name: "Tick all" }));
	expect(within(card).getByRole("button", { name: "Keep all 4 parts" })).toBeEnabled();
	await user.click(within(card).getByRole("checkbox", { name: "Ad interests" }));
	await user.click(within(card).getByRole("button", { name: "Keep 3 parts" }));

	const done = await offer("Kept 3 parts of your export");
	expect(done).toHaveFocus();
	expect(within(done).getByRole("link", { name: "See it in Insights" })).toHaveAttribute(
		"href",
		"/insights?tab=export",
	);
	const kept = within(await keptCard()).getAllByRole("listitem");
	expect(kept.map((row) => row.querySelector("p")!.textContent)).toEqual([
		"Saved library",
		"Searches",
		"Join date & followers",
	]);
});

it("keeps the choices when they can't be saved, says why, and tries again", async () => {
	const user = await openAfterImport({ parts: pick("playlists", "searches", "interests") });
	const card = await offer();
	await user.click(within(card).getByRole("checkbox", { name: "Searches" }));
	vi.mocked(updateAccountData).mockRejectedValueOnce(new Error("The disk is full."));
	await user.click(within(card).getByRole("button", { name: "Keep 2 parts" }));
	expect(await within(card).findByRole("alert")).toHaveTextContent("Nothing was kept. The disk is full.");
	expect(within(card).getByRole("checkbox", { name: "Searches" })).not.toBeChecked();
	await user.click(within(card).getByRole("button", { name: "Try again" }));
	expect(await offer("Kept 2 parts of your export")).toHaveTextContent("Playlists, Ad interests.");
});

it("shows an export without plays as what it is, with the files it couldn't read or left alone", async () => {
	const user = await openAfterImport(
		{
			parts: pick("taste"),
			leftAlone: ["address", "payments", "messages"],
			unread: [{ name: "Playlist2.json", error: "Damaged or incomplete file" }],
		},
		false,
	);
	const card = await offer("In your export");
	expect(card).toHaveFocus();
	expect(screen.queryByRole("heading", { name: "Import complete" })).toBeNull();
	expect(card).toHaveTextContent("1 file couldn't be read in full:Playlist2.json: Damaged or incomplete file");
	expect(card).toHaveTextContent("Left unopened: payments, messages and your address.");
	await user.click(within(card).getByRole("button", { name: "Not now" }));
	expect(screen.queryByRole("region", { name: "In your export" })).toBeNull();
	expect(screen.getByRole("button", { name: "Choose files" })).toHaveFocus();
});

it("says which files were left alone when there was nothing else to keep", async () => {
	await openAfterImport({ leftAlone: ["payments"] });
	expect(await offer("Import complete")).toHaveTextContent("Left unopened: payments.");
	expect(screen.queryByRole("region", { name: "Also in your export" })).toBeNull();
});

it("removes a kept part and puts it back as it was, and removes all of them once asked", async () => {
	await keep("library", "searches", "interests");
	const user = userEvent.setup();
	renderWithProviders(<Import />, { route: "/import" });
	const card = await keptCard();
	const remove = (name: string) => within(card).getByRole("button", { name: `Remove ${name}` });
	await user.click(remove("Searches"));
	await waitFor(() => expect(within(card).getAllByRole("listitem")).toHaveLength(2));
	expect(remove("Ad interests")).toHaveFocus();
	const removed = useToasts.getState().toasts.at(-1)!;
	expect(removed.title).toBe("Removed Searches");
	act(() => removed.action!.run());
	await waitFor(() => expect(within(card).getAllByRole("listitem")).toHaveLength(3));
	expect(await loadAccountData("demo")).toMatchObject({
		importedAt: { searches: DAY },
		parts: { searches: { searches: sample.searches!.searches } },
	});

	await user.click(within(card).getByRole("button", { name: "Remove all" }));
	const dialog = screen.getByRole("dialog", { name: "Remove everything kept from your export?" });
	expect(dialog).toHaveTextContent("Your listening history stays");
	await user.click(within(dialog).getByRole("button", { name: "Remove all" }));
	await waitFor(() => expect(screen.queryByRole("region", { name: "Kept from your export" })).toBeNull());
	expect(await loadAccountData("demo")).toMatchObject({ parts: {} });
	expect(screen.getByRole("button", { name: "Choose files" })).toHaveFocus();
});

it("says when what was kept can't be opened, and tries again", async () => {
	await keep("library");
	vi.mocked(loadAccountData).mockRejectedValueOnce(new Error("The database is locked."));
	const user = userEvent.setup();
	renderWithProviders(<Import />, { route: "/import" });
	const alert = await screen.findByRole("alert");
	expect(alert).toHaveTextContent("What you kept from your export couldn't be opened. The database is locked.");
	await user.click(within(alert).getByRole("button", { name: "Try again" }));
	expect(await keptCard()).toBeInTheDocument();
});

it("says it's opening what was kept only once that takes a while", async () => {
	vi.mocked(loadAccountData).mockReturnValueOnce(new Promise(() => undefined));
	renderWithProviders(<Import />, { route: "/import" });
	const opening = { name: "Opening what you kept from your export" };
	expect(screen.queryByRole("status", opening)).toBeNull();
	expect(await screen.findByRole("status", opening)).toBeInTheDocument();
});

it("says how many files gave nothing, rather than counting them as read", async () => {
	await openAfterImport({});
	act(() =>
		useImportJob.setState({
			results: [
				{ ...emptyResult("Streaming_History_Audio_2023.json"), kind: "extended", added: 1200 },
				emptyResult("Streaming_History_Audio_2024.json", "Damaged or incomplete file"),
			],
		}),
	);
	expect(await screen.findByText("1,200 new plays from 1 file.", { exact: false })).toHaveTextContent(
		"1,200 new plays from 1 file. Nothing could be read from 1 other file: the list says why.",
	);
});
