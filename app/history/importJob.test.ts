import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAccountData } from "../accountData/demo";
import { PartsReader } from "../accountData/reader";
import { loadAccountData, updateAccountData } from "../accountData/storage";
import type * as AccountStorage from "../accountData/storage";
import type { FoundData, Parts } from "../accountData/types";
import { clearDevlog, getDevlog } from "../lib/devlog";
import { useToasts } from "../lib/notify";
import { enterDemo, signOut, useAuth } from "../spotify/auth";
import type { Dataset } from "./dataset";
import { DatasetBuilder } from "./datasetBuilder";
import {
	declineFound,
	deleteHistory,
	keepFound,
	partsOnOffer,
	refuseImport,
	startImport,
	tickParts,
	useImportJob,
	watchImport,
} from "./importJob";
import type { ImportMessage, ImportRequest } from "./import.worker";
import { emptyResult } from "./parse";
import * as storage from "./storage";
import { cancelImport, useHistory } from "./store";

vi.mock("../accountData/storage", async (importOriginal) => {
	const actual = await importOriginal<typeof AccountStorage>();
	return { ...actual, updateAccountData: vi.fn(actual.updateAccountData) };
});

/** Stands in for the import worker, and answers when told to. */
class FakeWorker {
	static started: FakeWorker[] = [];
	onmessage: ((event: MessageEvent<ImportMessage>) => void) | null = null;
	onerror: unknown = null;
	stopped = false;
	files: File[] = [];
	private base!: Dataset;
	constructor() {
		FakeWorker.started.push(this);
	}
	postMessage(request: ImportRequest): void {
		this.base = request.base;
		this.files = request.files;
	}
	terminate(): void {
		this.stopped = true;
	}
	private tell(data: ImportMessage): void {
		if (!this.stopped) this.onmessage?.({ data } as MessageEvent<ImportMessage>);
	}
	progress(): void {
		this.tell({ type: "progress", file: "a.json", index: 0, count: 1, plays: 0 });
	}
	fail(message: string, logAs?: string): void {
		this.tell({ type: "error", message, logAs });
	}
	/** The end of an export with these parts besides `plays` plays and `podcasts` episodes; no plays at all when null. */
	finish(plays: number | null, found: Partial<Parts> | null = null, podcasts = 0): void {
		const parts: FoundData | null = found && { parts: found, leftAlone: ["payments"], unread: [] };
		if (plays === null) {
			this.tell({ type: "done", dataset: null, results: [], found: parts });
			return;
		}
		const builder = new DatasetBuilder(this.base);
		for (let i = 0; i < plays; i++)
			builder.add({
				ts: Date.UTC(2024, 0, 1) + i * 3_600_000,
				ms: 200_000,
				track: `Song ${i}`,
				artist: "Band",
				album: "LP",
				uri: null,
				flags: 0,
				platform: "Windows",
				country: null,
			});
		this.tell({
			type: "done",
			dataset: builder.finish(),
			results: [{ ...emptyResult("a.json"), kind: "extended", added: plays, podcasts }],
			found: parts,
		});
	}
}

const FILES = [new File(["[]"], "a.json")];
const reading = (n: number) => vi.waitUntil(() => FakeWorker.started[n - 1]);
const toasts = () => useToasts.getState().toasts.map((t) => t.title);
const open = vi.fn();
const job = () => useImportJob.getState();
const { library, searches, interests } = demoAccountData().parts;

/** Imports an export holding these parts, for the demo. */
async function importParts(found: Partial<Parts> | null, plays: number | null = 3, podcasts = 0): Promise<void> {
	FakeWorker.started = [];
	const done = startImport(FILES, "demo", open);
	(await reading(1)).finish(plays, found, podcasts);
	await done;
}

/** Holds the next save until the returned function is called. */
function holdSave(): () => void {
	const save = storage.saveDataset;
	let release = () => undefined as void;
	const held = new Promise<void>((resolve) => (release = resolve));
	vi.spyOn(storage, "saveDataset").mockImplementationOnce(async (next, prev) => {
		await held;
		return save(next, prev);
	});
	return release;
}

beforeEach(() => {
	FakeWorker.started = [];
	vi.stubGlobal("Worker", FakeWorker);
	useToasts.setState({ toasts: [] });
	useHistory.getState().reset();
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe("asking the browser to keep the history", () => {
	it("is done once after an import, however many files it had, and never for the demo", async () => {
		const persist = vi.fn(() => Promise.resolve(true));
		vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, { storage: { persist } }));
		await importParts(null);
		expect(persist).not.toHaveBeenCalled();

		useHistory.getState().reset();
		FakeWorker.started = [];
		await useHistory.getState().load("keeper");
		const done = startImport(FILES, "keeper", open);
		await reading(1);
		void startImport(FILES, "keeper", open);
		FakeWorker.started[0].finish(2);
		(await reading(2)).finish(4);
		expect(persist).not.toHaveBeenCalled();
		await done;
		expect(persist).toHaveBeenCalledTimes(1);
	});

	it("isn't done when nothing was read", async () => {
		const persist = vi.fn(() => Promise.resolve(true));
		vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, { storage: { persist } }));
		await useHistory.getState().load("nobody");
		const done = startImport(FILES, "nobody", open);
		(await reading(1)).fail("Not a Spotify export.");
		await done;
		expect(persist).not.toHaveBeenCalled();
	});
});

describe("an import", () => {
	it("being saved as its account signs out says nothing to the next one, whose own import starts", async () => {
		await useHistory.getState().load("first");
		const release = holdSave();
		const first = startImport(FILES, "first", open);
		(await reading(1)).finish(3);
		await vi.waitUntil(() => useImportJob.getState().phase === "saving");
		useHistory.getState().reset();
		await useHistory.getState().load("second");
		const second = startImport(FILES, "second", open);
		release();
		await first;
		expect(toasts()).toEqual([]);
		(await reading(2)).finish(5);
		await second;
		expect(toasts()).toEqual(["Imported 5 plays"]);
		expect(useImportJob.getState()).toMatchObject({ owner: "second", phase: "idle", results: [{ added: 5 }] });
		expect((await storage.loadDataset("first"))?.ts.length).toBe(3);
		expect((await storage.loadDataset("second"))?.ts.length).toBe(5);
	});

	it("being saved as the same account signs in again shows once it's in, though the history had been read before", async () => {
		const save = holdSave();
		const importing = startImport(FILES, "again", open);
		(await reading(1)).finish(3);
		await vi.waitUntil(() => job().phase === "saving");
		useHistory.getState().reset();
		useAuth.setState({ status: "signed-in" });
		await useHistory.getState().load("again");
		expect(useHistory.getState().dataset).toBeNull();
		save();
		await importing;
		await vi.waitFor(() => expect(useHistory.getState().dataset?.ts).toHaveLength(3));
		expect(toasts()).toEqual([]);
		useAuth.setState({ status: "signed-out" });
	});

	it("read again because another tab saved meanwhile can still be cancelled, and stops with its session", async () => {
		await useHistory.getState().load("me");
		for (const stop of [cancelImport, () => useHistory.getState().reset()]) {
			FakeWorker.started = [];
			await useHistory.getState().load("me");
			vi.spyOn(storage, "saveDataset").mockRejectedValueOnce(new storage.HistoryChangedError());
			const job = startImport(FILES, "me", open);
			(await reading(1)).finish(3);
			const again = await reading(2);
			again.progress();
			expect(useImportJob.getState().phase).toBe("reading");
			stop();
			expect(again.stopped).toBe(true);
			await job;
			expect(useImportJob.getState().phase).toBe("idle");
		}
		expect(toasts()).toEqual(["Import cancelled"]);
		expect(await storage.loadDataset("me")).toBeNull();
	});

	it("goes on with files added while it runs, and says at the end what all of them did", async () => {
		await useHistory.getState().load("me");
		const release = holdSave();
		const done = startImport(FILES, "me", open);
		void startImport([new File(["[]"], "b.json"), new File(["[]"], "c.json")], "me", open);
		expect(job().next).toBe(2);
		(await reading(1)).finish(3, { library });
		await vi.waitUntil(() => job().phase === "saving");
		void startImport([new File(["[]"], "d.json")], "me", open);
		expect(job().next).toBe(3);
		release();
		const second = await reading(2);
		expect(second.files.map((f) => f.name)).toEqual(["b.json", "c.json", "d.json"]);
		expect(job()).toMatchObject({ phase: "reading", next: 0 });
		second.finish(5, { searches });
		await done;
		expect(job()).toMatchObject({ phase: "idle", next: 0, results: [{ added: 3 }, { added: 5 }] });
		expect(partsOnOffer(job().found)).toEqual(["library", "searches"]);
		expect(toasts()).toEqual(["Imported 8 plays"]);
		expect((await storage.loadDataset("me"))?.ts.length).toBe(5);
	});

	it("tells what some files did although others added to it can't be read", async () => {
		await useHistory.getState().load("me");
		const leave = watchImport();
		const done = startImport(FILES, "me", open);
		void startImport(FILES, "me", open);
		(await reading(1)).finish(3);
		const second = await reading(2);
		void startImport(FILES, "me", open);
		second.fail("Damaged.");
		(await reading(3)).finish(4);
		await done;
		expect(job()).toMatchObject({ phase: "idle", error: "Damaged.", results: [{ added: 3 }, { added: 4 }] });
		leave();
	});

	it("that fails names the file on screen, but not in the developer log", async () => {
		clearDevlog();
		const done = startImport([new File(["x"], "Sam Smith data.zip")], "demo", open);
		(await reading(1)).fail("Nothing was imported. Sam Smith data.zip: Damaged zip.", "Nothing was imported: Damaged zip");
		await done;
		expect(useToasts.getState().toasts.at(-1)?.description).toContain("Sam Smith data.zip");
		const errors = getDevlog().filter((e) => e.kind === "error");
		expect(errors.map((e) => e.message)).toEqual(["Nothing was imported: Damaged zip", "Nothing was imported: Damaged zip"]);
		expect(JSON.stringify(getDevlog())).not.toContain("Sam Smith");
	});

	it("is stopped by deleting the history, files added to it too, and brings nothing back", async () => {
		await useHistory.getState().load("me");
		for (const saving of [false, true]) {
			FakeWorker.started = [];
			useToasts.setState({ toasts: [] });
			const release = saving ? holdSave() : () => undefined;
			const done = startImport(FILES, "me", open);
			void startImport(FILES, "me", open);
			const worker = await reading(1);
			if (saving) {
				worker.finish(3);
				await vi.waitUntil(() => job().phase === "saving");
			}
			const deleted = deleteHistory();
			release();
			await Promise.all([done, deleted]);
			expect(FakeWorker.started).toHaveLength(1);
			expect(worker.stopped).toBe(true);
			expect(job()).toMatchObject({ phase: "idle", next: 0, results: null, error: null });
			expect(useHistory.getState().dataset).toBeNull();
			expect(await storage.loadDataset("me")).toBeNull();
			expect(toasts()).toEqual(saving ? ["Imported 3 plays"] : []);
		}
	});

	it("cancelled, leaves the files added to it unread, and says that what had been read stays", async () => {
		await useHistory.getState().load("me");
		const done = startImport(FILES, "me", open);
		void startImport(FILES, "me", open);
		(await reading(1)).finish(3);
		await reading(2);
		void startImport(FILES, "me", open);
		cancelImport();
		await done;
		expect(FakeWorker.started).toHaveLength(2);
		expect(job()).toMatchObject({ phase: "idle", next: 0, error: null, results: [{ added: 3 }] });
		expect(useToasts.getState().toasts).toMatchObject([
			{ title: "Import cancelled", description: "What had been read is in your history." },
		]);
	});
});

describe("what an import finds besides plays", () => {
	beforeEach(async () => {
		enterDemo();
		await useHistory.getState().load("demo");
	});
	afterEach(() => signOut());

	it("waits for an answer after its results have been seen, with what was unticked, and goes with the session", async () => {
		const leave = watchImport();
		await importParts({ library, searches });
		tickParts(["searches"], false);
		leave();
		expect(job()).toMatchObject({ results: null, owner: "demo", unticked: ["searches"] });
		expect(partsOnOffer(job().found)).toEqual(["library", "searches"]);

		signOut();
		expect(job()).toMatchObject({ found: null, unticked: [], owner: null });
	});

	it("is kept once, only the ticked parts; if that fails, the offer stays with the reason and the choices", async () => {
		const leave = watchImport();
		await importParts({ library, searches });
		tickParts(["searches"], false);
		vi.mocked(updateAccountData).mockRejectedValueOnce(new Error("The disk is full."));
		await keepFound();
		expect(job()).toMatchObject({ keeping: false, keepError: "The disk is full.", unticked: ["searches"], kept: null });
		expect(partsOnOffer(job().found)).toHaveLength(2);
		expect(await loadAccountData("demo")).toBeUndefined();

		await keepFound();
		expect(job()).toMatchObject({ found: null, keepError: null, kept: ["library"] });
		expect(await loadAccountData("demo")).toMatchObject({ parts: { library: { songs: library!.songs } } });
		leave();
		expect(job().kept).toBeNull();
	});

	it("says so on another page when it couldn't be kept", async () => {
		await importParts({ library });
		useToasts.setState({ toasts: [] });
		vi.mocked(updateAccountData).mockRejectedValueOnce(new Error("The disk is full."));
		await keepFound();
		expect(useToasts.getState().toasts).toMatchObject([
			{ tone: "error", title: "Couldn't keep what you chose", description: "The disk is full." },
		]);
	});

	it("is left alone by an import that fails, is cancelled or finds no more, and added to by one that does", async () => {
		await importParts({ library });
		for (const stop of [() => FakeWorker.started[0].fail("No streaming history files found."), cancelImport]) {
			FakeWorker.started = [];
			const done = startImport(FILES, "demo", open);
			await reading(1);
			stop();
			await done;
			expect(partsOnOffer(job().found)).toEqual(["library"]);
		}
		await importParts(null);
		expect(partsOnOffer(job().found)).toEqual(["library"]);
		await importParts({ interests });
		expect(partsOnOffer(job().found)).toEqual(["library", "interests"]);
	});

	it("is left alone by files that can't be imported, as an import that is running is", async () => {
		await importParts({ library });
		refuseImport("Nothing in that folder.");
		expect(job()).toMatchObject({ phase: "idle", error: "Nothing in that folder." });
		expect(partsOnOffer(job().found)).toEqual(["library"]);

		FakeWorker.started = [];
		const done = startImport(FILES, "demo", open);
		await reading(1);
		refuseImport("Nothing in that folder.");
		expect(job()).toMatchObject({ phase: "reading", error: null });
		expect(toasts()).toContain("Couldn't add those files");
		FakeWorker.started[0].finish(3);
		await done;
		expect(job()).toMatchObject({ phase: "idle", error: null, results: [{ added: 3 }] });
	});

	it("adds an earlier export's searches to a later one's, as keeping one after the other does", async () => {
		const search = (year: number) => ({ at: Date.UTC(year, 5, 1), query: `in ${year}`, opened: [] });
		await importParts({ library, searches: { searches: [search(2023)] } });
		await importParts({ searches: { searches: [search(2024)] } });
		expect(partsOnOffer(job().found)).toEqual(["library", "searches"]);
		expect(job().found!.parts.searches!.searches.map((s) => s.query)).toEqual(["in 2024", "in 2023"]);
	});

	it("adds to the playlists on offer those of the export's next file", async () => {
		const file = (...lists: [name: string, first: number, last: number][]) => {
			const reader = new PartsReader();
			const items = (first: number, last: number) =>
				Array.from({ length: last - first + 1 }, (_, i) => ({
					track: { trackName: `Song ${first + i}`, artistName: "A" },
				}));
			const playlists = lists.map(([name, first, last]) => ({
				name,
				lastModifiedDate: "2026-05-01",
				items: items(first, last),
			}));
			reader.read("playlists", "Playlist1.json", { playlists });
			return reader.finish();
		};
		// "Long" goes on from the first file to the second.
		const [one, two, three] = [
			file(["Short", 1, 3], ["Long", 1, 20]),
			file(["Long", 18, 35], ["Mid", 5, 6]),
			file(["Last", 40, 41]),
		];
		for (const files of [
			[one, two, three],
			[three, two, one],
			[one, three, two, one, two],
		]) {
			useImportJob.setState({ found: null });
			for (const f of files) await importParts(f);
			const { lists, songs } = job().found!.parts.playlists!;
			expect(lists.map((p) => `${p.name} ${p.songs.length}`).sort()).toEqual(["Last 2", "Long 38", "Mid 2", "Short 3"]);
			const long = lists.find((p) => p.name === "Long")!;
			expect(new Set(long.songs.map((i) => songs[i].name)).size).toBe(35);
		}
	});

	it("can be declined, and brought back while the toast shows", async () => {
		await importParts({ library, searches });
		tickParts(["searches"], false);
		useToasts.setState({ toasts: [] });
		declineFound();
		expect(job().found).toBeNull();
		const [{ title, action }] = useToasts.getState().toasts;
		expect(title).toBe("Nothing else was kept");
		action!.run();
		expect(partsOnOffer(job().found)).toHaveLength(2);
		expect(job().unticked).toEqual(["searches"]);

		declineFound();
		const undo = useToasts.getState().toasts.at(-1)!.action!;
		signOut();
		undo.run();
		expect(job().found).toBeNull();
	});

	it("is led to by the toast from another page, whose words fit what was imported", async () => {
		const said = () => useToasts.getState().toasts.at(-1)!;
		await importParts({ library }, null);
		expect(said()).toMatchObject({
			title: "Found Saved library",
			description: "Choose what to keep from your export.",
			action: { label: "Choose" },
		});
		said().action!.run();
		expect(open).toHaveBeenCalledOnce();
		await importParts({ library }, 3);
		expect(said()).toMatchObject({ title: "Imported 3 plays", action: { label: "Choose" } });
		expect(said().description).toMatch(/^[\d,]+ plays in your history\. Choose what else to keep from your export\.$/);

		const leave = watchImport();
		await importParts({ library }, 0, 2);
		expect(said()).toMatchObject({ title: "Imported 2 podcast or audiobook plays", action: undefined });
		leave();
		await importParts({ library, searches, interests }, 0);
		expect(said()).toMatchObject({
			title: "Found Saved library, Searches and Ad interests",
			description: "No new plays. Choose what to keep from your export.",
		});
		// Nothing in this one, but the last one's parts still wait.
		await importParts(null, 0);
		expect(said()).toMatchObject({ title: "No new plays found", action: { label: "Choose" } });
		declineFound();
		await importParts(null, 0);
		expect(said()).toMatchObject({ title: "No new plays found", action: undefined });
	});
});

describe("an export without plays", () => {
	const found: FoundData = {
		parts: { interests: { interests: ["Coffee"], codes: null } },
		leftAlone: ["payments"],
		unread: [],
	};

	it("hands over what it held and leaves the history as it was, saving nothing", async () => {
		const first = startImport(FILES, "me", open);
		(await reading(1)).finish(3);
		await first;
		const before = useHistory.getState().dataset;
		const save = vi.spyOn(storage, "saveDataset");
		const second = startImport(FILES, "me", open);
		(await reading(2)).finish(null, found.parts);
		await second;
		expect(save).not.toHaveBeenCalled();
		expect(useHistory.getState().dataset).toBe(before);
		expect(useImportJob.getState()).toMatchObject({ phase: "idle", found, error: null });
	});

	it("makes no empty history for an account that has none", async () => {
		const importing = startImport(FILES, "someone new", open);
		(await reading(1)).finish(null, found.parts);
		await importing;
		expect(useHistory.getState()).toMatchObject({ owner: "someone new", dataset: null });
		expect(await storage.loadDataset("someone new")).toBeNull();
		expect(useImportJob.getState().found).toEqual(found);
	});
});
