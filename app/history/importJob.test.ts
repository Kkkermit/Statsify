import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundData } from "../accountData/types";
import { useToasts } from "../lib/notify";
import { DatasetBuilder, type Dataset } from "./dataset";
import { startImport, useImportJob } from "./importJob";
import type { ImportMessage, ImportRequest } from "./import.worker";
import { emptyResult } from "./parse";
import * as storage from "./storage";
import { cancelImport, useHistory } from "./store";

/** Stands in for the import worker: each says what a file of `plays` plays would when told to. */
class FakeWorker {
	static started: FakeWorker[] = [];
	onmessage: ((event: MessageEvent<ImportMessage>) => void) | null = null;
	onerror: unknown = null;
	stopped = false;
	private base!: Dataset;
	constructor() {
		FakeWorker.started.push(this);
	}
	postMessage(request: ImportRequest): void {
		this.base = request.base;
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
	finish(plays: number): void {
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
			results: [{ ...emptyResult("a.json"), kind: "extended", added: plays }],
			found: null,
		});
	}
	/** As the worker answers when an export had no plays in it. */
	finishWithoutPlays(found: FoundData): void {
		this.tell({ type: "done", dataset: null, results: [], found });
	}
}

const FILES = [new File(["[]"], "a.json")];
const reading = (n: number) => vi.waitUntil(() => FakeWorker.started[n - 1]);
const toasts = () => useToasts.getState().toasts.map((t) => t.title);

/** Hold the next save until the returned function is called. */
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

describe("an import", () => {
	it("being saved as its account signs out says nothing to the next one, whose own import starts", async () => {
		await useHistory.getState().load("first");
		const release = holdSave();
		const first = startImport(FILES, "first");
		(await reading(1)).finish(3);
		await vi.waitUntil(() => useImportJob.getState().phase === "saving");
		useHistory.getState().reset();
		await useHistory.getState().load("second");
		const second = startImport(FILES, "second");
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

	it("read again because another tab saved meanwhile can still be cancelled, and stops with its session", async () => {
		await useHistory.getState().load("me");
		for (const stop of [cancelImport, () => useHistory.getState().reset()]) {
			FakeWorker.started = [];
			await useHistory.getState().load("me");
			vi.spyOn(storage, "saveDataset").mockRejectedValueOnce(new storage.HistoryChangedError());
			const job = startImport(FILES, "me");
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
});

describe("an export without plays", () => {
	const found: FoundData = { parts: { interests: { interests: ["Coffee"] } }, leftAlone: ["payments"], unread: [] };

	it("hands over what it held and leaves the history as it was, saving nothing", async () => {
		const first = startImport(FILES, "me");
		(await reading(1)).finish(3);
		await first;
		const before = useHistory.getState().dataset;
		const save = vi.spyOn(storage, "saveDataset");
		const second = startImport(FILES, "me");
		(await reading(2)).finishWithoutPlays(found);
		await second;
		expect(save).not.toHaveBeenCalled();
		expect(useHistory.getState().dataset).toBe(before);
		expect(useImportJob.getState()).toMatchObject({ phase: "idle", found, error: null });
	});

	it("makes no empty history for an account that has none", async () => {
		const importing = startImport(FILES, "someone new");
		(await reading(1)).finishWithoutPlays(found);
		await importing;
		expect(useHistory.getState()).toMatchObject({ owner: "someone new", dataset: null });
		expect(await storage.loadDataset("someone new")).toBeNull();
		expect(useImportJob.getState().found).toEqual(found);
	});
});
