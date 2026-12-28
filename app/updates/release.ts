import { REPO_URL } from "../lib/env";

/** One part of the release notes, such as "New features". */
export interface NotesSection {
	title: string | null;
	items: string[];
}

/** The latest release, as the shell reports it (`Release` in src-tauri/src/updates.rs). */
export interface AppRelease {
	version: string;
	/** Newer than the version that is running. */
	newer: boolean;
	notes: NotesSection[];
	/** When it came out (ms), if it says. */
	published: number | null;
	/**
	 * How this copy gets it: `install` in place, `move` it to a folder it can be replaced in first (a
	 * Mac app opened from its disk image), or `download` it by hand (a portable copy, a .deb).
	 */
	method: "install" | "move" | "download";
}

const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]{1,32})?$/;
const LIMITS = { characters: 20_000, items: 100 };

/** The notes `scripts/update-manifest.ts` writes: a title on a line of its own, then "- " for each change. */
function parseNotes(text: unknown): NotesSection[] {
	if (typeof text !== "string") return [];
	const sections: NotesSection[] = [];
	let items = 0;
	for (const line of text.slice(0, LIMITS.characters).split("\n")) {
		const words = line.trim();
		if (!words || items >= LIMITS.items) continue;
		if (!words.startsWith("- ")) {
			sections.push({ title: words, items: [] });
			continue;
		}
		if (!sections.length) sections.push({ title: null, items: [] });
		sections[sections.length - 1].items.push(words.slice(2));
		items += 1;
	}
	return sections.filter((section) => section.items.length > 0);
}

/** The shell's answer, checked: what it holds came from the network. Throws what to tell the user. */
export function parseRelease(raw: unknown): AppRelease {
	const { version, newer, notes, published, method } = (raw && typeof raw === "object" ? raw : {}) as Record<
		string,
		unknown
	>;
	if (typeof version !== "string" || !VERSION.test(version)) {
		throw new Error("GitHub didn't say what the latest version is. Try again later.");
	}
	return {
		version,
		newer: newer === true,
		notes: parseNotes(notes),
		published: typeof published === "number" && Number.isFinite(published) && published > 0 ? published : null,
		method: method === "install" || method === "move" ? method : "download",
	};
}

/** The release's own page on GitHub, with a file for every system. */
export const releaseUrl = (version: string): string => `${REPO_URL}/releases/tag/v${version}`;
