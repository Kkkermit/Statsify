/**
 * New versions of the desktop app. The shell does the work (src-tauri/src/updates.rs): it asks
 * GitHub what the latest release is, and downloads, verifies and installs it. This side decides
 * when to ask, what to offer, and what the Updates page shows.
 */
import { create } from "zustand";
import { historySettled } from "../history/store";
import { flushKept } from "../lib/keptState";
import { toast, useToasts } from "../lib/notify";
import { appInfo, invokeDesktop } from "../lib/platform";
import { sleep } from "../lib/sleep";
import { readJSON, writeJSON } from "../lib/storage";
import { asRecord } from "../lib/validate";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import { useUpdateOffer } from "./offer";
import { parseRelease, type AppRelease } from "./release";

const CHECK_EVERY_MS = 6 * 60 * 60_000;
/** Timers stand still while a computer sleeps: looking this often finds a check overdue soon after it wakes. */
const LOOK_EVERY_MS = 10 * 60_000;
/** An update waits this long for plays, and for settings, still being saved: a disk that never answers can't hold it up for good. */
const SAVING_MS = { history: 30_000, settings: 5_000 };
/** What the shell answers to a download it was told to stop. */
const CANCELLED = "cancelled";

interface UpdatesState {
	/** The latest release, as of the last check that got an answer. */
	release: AppRelease | null;
	checkedAt: number | null;
	busy: "checking" | "downloading" | "installing" | null;
	progress: { received: number; total: number | null } | null;
	error: string | null;
	/** The version the user doesn't want to hear about again. */
	skipped: string | null;
	/** The version that is running, once the shell has said. */
	running: string | null;
}

const MEMORY_KEY = "ss.updates";

interface Memory {
	skipped: string | null;
	/** The last version a toast offered: each is offered that way once. */
	offered: string | null;
	/** The version that ran last, to say so after an update. */
	ran: string | null;
}

function memory(): Memory {
	const saved = asRecord(readJSON<unknown>(MEMORY_KEY, null));
	const text = (key: keyof Memory) => {
		const value = saved?.[key];
		return typeof value === "string" && value.length <= 64 ? value : null;
	};
	return { skipped: text("skipped"), offered: text("offered"), ran: text("ran") };
}

const remember = (change: Partial<Memory>) => writeJSON(MEMORY_KEY, { ...memory(), ...change });

export const useUpdates = create<UpdatesState>(() => ({
	release: null,
	checkedAt: null,
	busy: null,
	progress: null,
	error: null,
	skipped: memory().skipped,
	running: null,
}));

const whatRuns = appInfo().then((info) => {
	useUpdates.setState({ running: info?.version ?? null });
	return info?.version ?? null;
});

const words = (err: unknown): string =>
	typeof err === "string" ? err : err instanceof Error ? err.message : "Something went wrong.";
const onUpdatesPage = () => window.location.pathname === "/updates";

function offer(): void {
	const { release, skipped } = useUpdates.getState();
	useUpdateOffer.setState({ version: release?.newer && release.version !== skipped ? release.version : null });
}

/** Ask what the latest release is, unless an answer or an update is already on its way. */
export async function checkForUpdate(): Promise<void> {
	if (useUpdates.getState().busy) return;
	useUpdates.setState({ busy: "checking", error: null });
	try {
		const release = parseRelease(await invokeDesktop("update_check"));
		useUpdates.setState({ busy: null, release, checkedAt: Date.now() });
		offer();
	} catch (err) {
		useUpdates.setState({ busy: null, error: words(err) });
	}
}

const newDownload = () => ({ started: false, cancelled: false });
/** The download under way: whether the shell has started it, and whether the user has had enough of it. */
let download = newDownload();

const stopDownload = () => void invokeDesktop("update_cancel").catch(() => undefined);

/** Stop the download. One the shell hasn't started yet is stopped as it starts (`installUpdate`). */
export function cancelDownload(): void {
	download.cancelled = true;
	if (download.started) stopDownload();
}

const atMost = (ms: number, work: Promise<unknown>) => Promise.race([work, sleep(ms)]);

/** Download the new version, install it and restart into it. */
export async function installUpdate(): Promise<void> {
	if (useUpdates.getState().busy) return;
	const mine = (download = newDownload());
	const orCancelled = () => {
		if (mine.cancelled) throw CANCELLED;
	};
	useUpdates.setState({ busy: "downloading", progress: null, error: null });
	let unlisten: (() => void) | undefined;
	try {
		const { listen } = await import("@tauri-apps/api/event");
		unlisten = await listen<UpdatesState["progress"]>("update-progress", ({ payload }) => {
			if (!mine.started && mine.cancelled) stopDownload();
			mine.started = true;
			useUpdates.setState({ progress: payload });
		});
		orCancelled();
		await invokeDesktop("update_download");
		orCancelled();
		useUpdates.setState({ busy: "installing" });
		await Promise.all([atMost(SAVING_MS.history, historySettled()), atMost(SAVING_MS.settings, flushKept())]);
		const { useImportJob } = await import("../history/importJob");
		if (useImportJob.getState().phase !== "idle") throw "Your export is still being imported. Update once that's done.";
		// The app closes once this has worked, so what it returns no longer matters.
		await invokeDesktop("update_install");
	} catch (err) {
		const error = err === CANCELLED ? null : words(err);
		useUpdates.setState({ busy: null, error });
		if (error && !onUpdatesPage()) toast("Statsify wasn't updated", { description: error, tone: "error" });
	} finally {
		unlisten?.();
	}
}

/** Stop offering the new version, or offer it again. The one after it is offered either way. */
export function skipUpdate(skip: boolean): void {
	const skipped = skip ? (useUpdates.getState().release?.version ?? null) : null;
	remember({ skipped });
	useUpdates.setState({ skipped });
	offer();
}

/** The toast leading to the Updates page. */
let news = 0;

/** The Updates page is open: what the toast leads to is on screen. */
export const closeNews = () => useToasts.getState().dismiss(news);

async function checkIfDue(open: () => void): Promise<void> {
	// The demo is the app without a network.
	if (!useSettings.getState().checkForUpdates || useAuth.getState().status === "demo") return;
	// One that failed counts for nothing: a computer that has just started or woken may not be online yet.
	const { checkedAt } = useUpdates.getState();
	if (checkedAt && Date.now() - checkedAt < CHECK_EVERY_MS) return;
	await checkForUpdate();
	// Nobody asked, so a check that failed is nobody's business: the next one may not.
	if (!onUpdatesPage()) useUpdates.setState({ error: null });
	const { version } = useUpdateOffer.getState();
	if (!version || memory().offered === version) return;
	remember({ offered: version });
	if (onUpdatesPage()) return;
	news = toast(`Statsify ${version} is out`, {
		description: "Update when it suits you.",
		action: { label: "See what's new", run: open },
		ofApp: true,
	});
}

async function sayIfUpdated(open: () => void): Promise<void> {
	const now = await whatRuns;
	const { ran } = memory();
	if (!now || now === ran) return;
	remember({ ran: now });
	if (ran) news = toast(`Statsify is now ${now}`, { tone: "success", action: { label: "See what's new", run: open }, ofApp: true });
}

/** Check now and every few hours, while the setting is on. `open` leads to the Updates page. Returns the function that stops it. */
export function keepChecking(open: () => void): () => void {
	void sayIfUpdated(open);
	void checkIfDue(open);
	const timer = setInterval(() => void checkIfDue(open), LOOK_EVERY_MS);
	return () => clearInterval(timer);
}
