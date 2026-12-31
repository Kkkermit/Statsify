/**
 * The import in progress, what the last one did, and what else it found for the user to choose from.
 * Kept outside the Import page, since an import goes on (and says how it ended) while other pages are open.
 */
import { create } from "zustand";
import { joinOffers, partSize } from "../accountData/parts";
import { keepParts } from "../accountData/store";
import { PART_IDS, type FoundData, type PartId } from "../accountData/types";
import { someParts } from "../components/accountData/partText";
import { devlog } from "../lib/devlog";
import { IS_DESKTOP } from "../lib/env";
import { pluralize } from "../lib/format";
import { toast } from "../lib/notify";
import { currentSession, useAuth } from "../spotify/auth";
import type { FileResult } from "./parse";
import {
	HISTORY_DELETED,
	historySession,
	IMPORT_CANCELLED,
	ImportError,
	importFiles,
	reread,
	StaleSessionError,
	useHistory,
	type ImportProgress,
} from "./store";

interface ImportJob {
	owner: string | null;
	/** "saving" once every file has been read: too late to cancel. */
	phase: "idle" | "reading" | "saving";
	progress: ImportProgress | null;
	/** Files added since it began, to be read after these. */
	next: number;
	results: FileResult[] | null;
	/** What the files held besides plays, on offer until the user has chosen what to keep. */
	found: FoundData | null;
	/** The parts on offer that the user has unticked. */
	unticked: PartId[];
	/** The chosen parts are being saved. */
	keeping: boolean;
	/** Why they couldn't be: they are still on offer. */
	keepError: string | null;
	/** What was kept, until the page is left. */
	kept: PartId[] | null;
	error: string | null;
}

const IDLE: ImportJob = {
	owner: null,
	phase: "idle",
	progress: null,
	next: 0,
	results: null,
	found: null,
	unticked: [],
	keeping: false,
	keepError: null,
	kept: null,
	error: null,
};

export const useImportJob = create<ImportJob>(() => IDLE);

useAuth.subscribe((state, before) => {
	if (state.session !== before.session || state.status !== before.status) useImportJob.setState(IDLE);
});

/** The parts of `found` with something in them, in the order they're offered. */
export const partsOnOffer = (found: FoundData | null): PartId[] =>
	found ? PART_IDS.filter((id) => partSize(id, found.parts)) : [];

/** The offer `owner` hasn't answered yet, if there is one. */
function waiting(owner: string | null): Partial<ImportJob> {
	const { owner: whose, found, unticked, keeping, keepError } = useImportJob.getState();
	return owner && whose === owner && partsOnOffer(found).length ? { owner, found, unticked, keeping, keepError } : {};
}

/** Whether the Import page is on screen, to show how an import ended. */
let watched = false;

/** Drops what the last import did, unless one is running, but not an offer still waiting. */
export function forgetImport(): void {
	const { owner, phase } = useImportJob.getState();
	if (phase === "idle") useImportJob.setState({ ...IDLE, ...waiting(owner) });
}

/** Called by the Import page as it opens. The cleanup forgets what it has shown. */
export function watchImport(): () => void {
	watched = true;
	return () => {
		watched = false;
		forgetImport();
	};
}

/** Shows why files can't be imported. */
export function refuseImport(error: string): void {
	const { owner, phase } = useImportJob.getState();
	if (phase === "idle") useImportJob.setState({ ...IDLE, ...waiting(owner), error });
	else toast("Couldn't add those files", { tone: "error", description: error });
}

export function tickParts(ids: readonly PartId[], on: boolean): void {
	useImportJob.setState((s) => ({
		unticked: on ? s.unticked.filter((id) => !ids.includes(id)) : [...new Set([...s.unticked, ...ids])],
	}));
}

/** Keeps the ticked parts. If they can't be saved, the offer stays. */
export async function keepFound(): Promise<void> {
	const { owner, found, unticked, keeping } = useImportJob.getState();
	const ids = partsOnOffer(found).filter((id) => !unticked.includes(id));
	if (!owner || !found || keeping || !ids.length) return;
	const session = currentSession();
	useImportJob.setState({ keeping: true, keepError: null });
	try {
		await keepParts(owner, found.parts, ids);
		if (currentSession() !== session) return;
		// Another import may have added to it meanwhile.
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

/** Drops the offer, with Undo while the toast shows. */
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

/** `parts` came with this import; `more` when any, from an earlier one too, wait for an answer. */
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

/** Deletes the history, with the import that would add to it. */
export async function deleteHistory(): Promise<void> {
	if (running?.session === historySession()) running.next = [];
	await useHistory.getState().clear();
	// "Import complete" would speak of plays that are gone.
	forgetImport();
}

/** A browser may clear a site's data when it runs short of room, unless it's asked not to. Some ask the user first. */
async function askToKeep(owner: string): Promise<void> {
	if (IS_DESKTOP || owner === "demo") return;
	const agreed = await navigator.storage?.persist?.().catch(() => false);
	devlog.event("import", `The browser ${agreed ? "will" : "won't promise to"} keep the history when it runs short of room`);
}

/** What the files of one import held, those added while it ran included. */
const withMore = (before: FoundData | null, more: FoundData | null): FoundData | null =>
	before && more
		? {
				parts: joinOffers(before.parts, more.parts),
				leftAlone: [...new Set([...before.leftAlone, ...more.leftAlone])],
				unread: [...before.unread, ...more.unread],
			}
		: (more ?? before);

/** The import running, if one is, and the files it has yet to start on. */
let running: { session: number; next: File[] } | null = null;

/**
 * Imports `files` into `owner`'s history, after those of the import running, if one is. `openImport`
 * opens the Import page.
 */
export async function startImport(files: File[], owner: string, openImport: () => void): Promise<void> {
	const session = historySession();
	if (!files.length) return;
	if (running?.session === session) {
		running.next.push(...files);
		useImportJob.setState({ next: running.next.length });
		return;
	}
	const run = { session, next: [...files] };
	running = run;
	/** An import still being saved when its account signs out ends without a word to the next one. */
	const live = () => historySession() === session;
	const tell = (state: Partial<ImportJob>) => {
		if (live()) useImportJob.setState(state);
	};
	const results: FileResult[] = [];
	let found: FoundData | null = null;
	let error: string | null = null;
	let logAs: string | undefined;
	/** In the whole history; null until something has been read. */
	let plays: number | null = null;
	let cancelled = false;
	while (live() && run.next.length) {
		const batch = run.next.splice(0);
		tell({ ...IDLE, ...waiting(owner), owner, phase: "reading" });
		try {
			const read = await importFiles(
				batch,
				owner,
				// The files are read again after "saving" if another tab saved the history meanwhile.
				(progress) => tell({ progress, phase: "reading" }),
				() => tell({ phase: "saving" }),
			);
			results.push(...read.results);
			found = withMore(found, read.found);
			plays = read.dataset.ts.length;
		} catch (err) {
			if (err instanceof StaleSessionError) break;
			const message = err instanceof Error ? err.message : String(err);
			cancelled = message === IMPORT_CANCELLED;
			if (cancelled) run.next = [];
			// "History deleted" says it all.
			else if (message !== HISTORY_DELETED) {
				error = message;
				logAs = err instanceof ImportError ? err.logAs : undefined;
			}
		}
	}
	// The next account may have started its own meanwhile.
	if (running !== run) return;
	running = null;
	if (!live()) {
		useImportJob.setState({ ...IDLE, ...waiting(owner) });
		if (plays !== null) void reread(owner);
		else if (useAuth.getState().status === "signed-in")
			toast("Your import was stopped", { description: "You signed in before it was done. Add your files again." });
		return;
	}
	// Parts an earlier import left waiting stay on offer, with these.
	const before = waiting(owner).found ?? null;
	const all: FoundData | null =
		found && before ? { ...found, parts: joinOffers(before.parts, found.parts) } : (found ?? before);
	const read = plays !== null;
	useImportJob.setState({ ...IDLE, ...waiting(owner), owner, results: read ? results : null, found: all, error });
	if (cancelled)
		toast("Import cancelled", {
			description: read ? "What had been read is in your history." : "Your history wasn't changed.",
		});
	if (error && !watched) toast("Couldn't import your history", { tone: "error", description: error, logAs });
	if (plays) void askToKeep(owner);
	if (read && !cancelled) sayDone(results, plays ?? 0, partsOnOffer(found), partsOnOffer(all).length > 0, openImport);
}
