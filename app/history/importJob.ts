/**
 * The import in progress, and what the last one did. Kept outside the Import page: reading a long
 * history takes a while and goes on while other pages are open, so coming back finds it where it is,
 * and one that fails meanwhile still says so.
 */
import { create } from "zustand";
import { pluralize } from "../lib/format";
import { toast } from "../lib/notify";
import type { FileResult } from "./parse";
import { IMPORT_CANCELLED, IMPORT_SIGNED_OUT, importFiles, StaleSessionError, type ImportProgress } from "./store";

export interface ImportJob {
	/** Whose history it is for: a result is never shown to another account. */
	owner: string | null;
	/** "saving" once every file has been read: too late to cancel. */
	phase: "idle" | "reading" | "saving";
	progress: ImportProgress | null;
	results: FileResult[] | null;
	error: string | null;
}

const IDLE: ImportJob = { owner: null, phase: "idle", progress: null, results: null, error: null };

export const useImportJob = create<ImportJob>(() => IDLE);

/** Whether the Import page is on screen, to show how an import ended. */
let watched = false;

/** Drop what the last import did, unless one is running. */
export function forgetImport(): void {
	if (useImportJob.getState().phase === "idle") useImportJob.setState(IDLE);
}

/** For the Import page while it's on screen. What it has shown isn't shown again on the next visit. */
export function watchImport(): () => void {
	watched = true;
	return () => {
		watched = false;
		forgetImport();
	};
}

/** Refuse an import before it starts, saying why on the page. */
export function refuseImport(error: string): void {
	useImportJob.setState({ ...IDLE, error });
}

/** Import `files` into `owner`'s history. One at a time: another while it runs is ignored. */
export async function startImport(files: File[], owner: string): Promise<void> {
	if (!files.length || useImportJob.getState().phase !== "idle") return;
	useImportJob.setState({ ...IDLE, owner, phase: "reading" });
	let end: Partial<ImportJob> = {};
	try {
		const { results, dataset } = await importFiles(
			files,
			owner,
			(progress) => useImportJob.setState({ progress }),
			() => useImportJob.setState({ phase: "saving" }),
		);
		end = { results };
		const added = results.reduce((n, r) => n + r.added, 0);
		toast(added ? `Imported ${pluralize(added, "play")}` : "No new plays found", {
			tone: added ? "success" : "info",
			description: `${pluralize(dataset.ts.length, "play")} in your history`,
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		if (message === IMPORT_CANCELLED) toast("Import cancelled", { description: "Your history wasn't changed." });
		// Signing out stops it: there is no page left to tell.
		else if (message !== IMPORT_SIGNED_OUT && !(err instanceof StaleSessionError)) {
			end = { error: message };
			if (!watched) toast("Couldn't import your history", { tone: "error", description: message });
		}
	} finally {
		useImportJob.setState({ ...IDLE, owner, ...end });
	}
}
