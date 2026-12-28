import { toast } from "./notify";

/** Copies `text`, with a toast saying `done` (none if empty). False, and a toast, if the clipboard is missing or refuses. */
export async function copyText(text: string, done: string): Promise<boolean> {
	try {
		if (!navigator.clipboard) throw new Error("Clipboard unavailable");
		await navigator.clipboard.writeText(text);
		if (done) toast(done, { tone: "success" });
		return true;
	} catch {
		toast("Couldn't copy", { description: "The clipboard isn't available here. Select the text and copy it instead.", tone: "error" });
		return false;
	}
}
