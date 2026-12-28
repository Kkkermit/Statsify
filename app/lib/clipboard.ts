import { toast } from "./notify";

/**
 * Copy text and confirm with a toast (none if `done` is empty). Resolves to whether it was copied:
 * the clipboard can be missing (insecure page) or refused (permissions), which a toast says.
 */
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
