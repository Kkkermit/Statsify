/**
 * The import in progress, what the last one did, and what else it found for the user to choose from.
 * Kept outside the Import page: reading a long history takes a while and goes on while other pages are
 * open, so coming back finds it where it is, and one that fails meanwhile still says so.
 */
import { create } from "zustand";
import { mergePart, partSize } from "../accountData/parts";
import { keepParts } from "../accountData/store";
import { PART_IDS, type FoundData, type PartId } from "../accountData/types";
import { someParts } from "../components/accountData/partText";
import { pluralize } from "../lib/format";
import { toast } from "../lib/notify";
import { currentSession, useAuth } from "../spotify/auth";
import type { FileResult } from "./parse";
import { historySession, IMPORT_CANCELLED, importFiles, StaleSessionError, type ImportProgress } from "./store";

export interface ImportJob {
	/** Whose history it is for: a result is never shown to another account. */
	owner: string | null;
	/** "saving" once every file has been read: too late to cancel. */
	phase: "idle" | "reading" | "saving";
	progress: ImportProgress | null;
	results: FileResult[] | null;
	/** What the files held besides plays. Its parts are on offer until the user has chosen what to keep. */
	found: FoundData | null;
	/** The parts on offer that the user has unticked. */
	unticked: PartId[];
	/** The chosen parts are being saved. */
	keeping: boolean;
	/** Why the chosen parts couldn't be saved. They are still on offer. */
	keepError: string | null;
	/** What was kept, for the page to say so until it's left. */
	kept: PartId[] | null;
	error: string | null;
}

const IDLE: ImportJob = {
	owner: null,
	phase: "idle",
	progress: null,
	results: null,
	found: null,
	unticked: [],
	keeping: false,
	keepError: null,
	kept: null,
	error: null,
};

export const useImportJob = create<ImportJob>(() => IDLE);

// What one account's export held never waits for the next.
useAuth.subscribe((state, before) => {
	if (state.session !== before.session || state.status !== before.status) useImportJob.setState(IDLE);
});

/** The parts of `found` there is something to keep of, in the order they're offered. */
export const partsOnOffer = (found: FoundData | null): PartId[] =>
	found ? PART_IDS.filter((id) => partSize(id, found.parts)) : [];

/** The offer still waiting for an answer from `owner`, if there is one. */
function waiting(owner: string | null): Partial<ImportJob> {
	const { owner: whose, found, unticked, keeping, keepError } = useImportJob.getState();
	return owner && whose === owner && partsOnOffer(found).length ? { owner, found, unticked, keeping, keepError } : {};
}

/** Whether the Import page is on screen, to show how an import ended. */
let watched = false;

/** Drop what the last import did, unless one is running. What it found stays until the user has chosen. */
export function forgetImport(): void {
	const { owner, phase } = useImportJob.getState();
	if (phase === "idle") useImportJob.setState({ ...IDLE, ...waiting(owner) });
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

/** Tick or untick parts on offer. */
export function tickParts(ids: readonly PartId[], on: boolean): void {
	useImportJob.setState((s) => ({
		unticked: on ? s.unticked.filter((id) => !ids.includes(id)) : [...new Set([...s.unticked, ...ids])],
	}));
}

/** Keep the ticked parts. If they can't be saved, the offer stays as it is, with the reason. */
export async function keepFound(): Promise<void> {
	const { owner, found, unticked, keeping } = useImportJob.getState();
	const ids = partsOnOffer(found).filter((id) => !unticked.includes(id));
	if (!owner || !found || keeping || !ids.length) return;
	const session = currentSession();
	useImportJob.setState({ keeping: true, keepError: null });
	try {
		await keepParts(owner, found.parts, ids);
		if (currentSession() !== session) return;
		// Unless another import has added to it meanwhile.
		const answered = useImportJob.getState().found === found;
		useImportJob.setState({
			keeping: false,
			...(answered && { found: null, unticked: [], kept: watched ? ids : null }),
		});
	} catch (err) {
		if (currentSession() !== session) return;
		const keepError = err instanceof Error ? err.message : String(err);
		useImportJob.setState({ keeping: false, keepError });
		if (!watched) toast("Couldn't keep what you chose", { tone: "error", description: keepError });
	}
}

/** "Not now": drop the offer, with a way back while the toast shows. */
export function declineFound(): void {
	const { owner, found, unticked, keeping } = useImportJob.getState();
	if (!found || keeping) return;
	const session = currentSession();
	useImportJob.setState({ found: null, unticked: [], keepError: null });
	toast("Nothing else was kept", {
		description: "Add your export again to choose later.",
		action: {
			label: "Undo",
			run: () => {
				const now = useImportJob.getState();
				if (currentSession() === session && now.phase === "idle" && !now.found)
					useImportJob.setState({ owner, found, unticked });
			},
		},
	});
}

/** What a finished import says, wherever the user is by then. `parts` came with it; `more`: some, its own or earlier ones, wait to be chosen. */
function sayDone(results: FileResult[], plays: number, parts: PartId[], more: boolean, openImport: () => void): void {
	const action = more && !watched ? { label: "Choose", run: openImport } : undefined;
	const added = results.reduce((n, r) => n + r.added, 0);
	const shows = results.reduce((n, r) => n + r.podcasts, 0);
	if (parts.length && !added && !shows) {
		const description = `${results.length ? "No new plays. " : ""}Choose what to keep from your export.`;
		toast(`Found ${someParts(parts)}`, { tone: "success", description, action });
		return;
	}
	const title = added
		? `Imported ${pluralize(added, "play")}`
		: shows
			? `Imported ${pluralize(shows, "podcast or audiobook play")}`
			: "No new plays found";
	const total = plays ? `${pluralize(plays, "play")} in your history` : "";
	toast(title, {
		tone: added || shows ? "success" : "info",
		description: more ? `${total ? `${total}. ` : ""}Choose what else to keep from your export.` : total || undefined,
		action,
	});
}

/** The session an import is running for, if one is. */
let running: number | null = null;

/**
 * Import `files` into `owner`'s history. One at a time: another while it runs is ignored.
 * `openImport` leads back to the Import page from wherever the user is when it ends.
 */
export async function startImport(files: File[], owner: string, openImport: () => void): Promise<void> {
	const session = historySession();
	if (!files.length || running === session) return;
	running = session;
	/** False once the account has signed out: an import being saved by then finishes without a word to the next one. */
	const live = () => historySession() === session;
	const tell = (state: Partial<ImportJob>) => {
		if (live()) useImportJob.setState(state);
	};
	tell({ ...IDLE, ...waiting(owner), owner, phase: "reading" });
	let end: Partial<ImportJob> = {};
	try {
		const { results, dataset, found } = await importFiles(
			files,
			owner,
			// "reading" each time: the files are read again if another tab saved the history meanwhile.
			(progress) => tell({ progress, phase: "reading" }),
			() => tell({ phase: "saving" }),
		);
		if (!live()) return;
		// Parts still waiting for an answer from the export before this one stay on offer with these,
		// together as they would be kept.
		const before = waiting(owner).found ?? null;
		let all = found ?? before;
		if (found && before) {
			all = { ...found, parts: { ...before.parts } };
			for (const id of PART_IDS) mergePart(all.parts, id, found.parts);
		}
		end = { owner, results, found: all };
		sayDone(results, dataset.ts.length, partsOnOffer(found), partsOnOffer(all).length > 0, openImport);
	} catch (err) {
		if (!live() || err instanceof StaleSessionError) return;
		const message = err instanceof Error ? err.message : String(err);
		if (message === IMPORT_CANCELLED) toast("Import cancelled", { description: "Your history wasn't changed." });
		else {
			end = { owner, error: message };
			if (!watched) toast("Couldn't import your history", { tone: "error", description: message });
		}
	} finally {
		// Unless the next account has started its own meanwhile.
		if (running === session) {
			running = null;
			useImportJob.setState({ ...IDLE, ...waiting(owner), ...end });
		}
	}
}
