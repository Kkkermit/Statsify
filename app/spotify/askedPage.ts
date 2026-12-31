import { useLocation } from "react-router";

/** Any origin will do to read an address of this app against: a desktop WebView's own isn't always one. */
const BASE = "https://statsify.invalid";

/** Longer than any address of a page of Statsify's. */
const MAX_LENGTH = 2_000;

/**
 * `value`, if it is the address (path, search and hash) of a page that signing in can open; never another site's, and
 * not the pages of the sign-in itself.
 */
export function pageAddress(value: unknown): string | null {
	if (typeof value !== "string" || value.length > MAX_LENGTH || !value.startsWith("/")) return null;
	let url: URL;
	try {
		url = new URL(value, BASE);
	} catch {
		return null;
	}
	const address = url.pathname + url.search + url.hash;
	if (url.origin !== BASE || address.startsWith("//") || /^\/(callback|setup)?\/?([?#]|$)/i.test(address)) return null;
	return address;
}

/**
 * The page a signed-out visitor asked for, which signing in opens. It stays with the landing page's entry in the
 * browser's history (`state.from`), so links from there to the set-up page and back pass it on.
 */
export function useAskedPage(): string | null {
	const state = useLocation().state as { from?: unknown } | null;
	return pageAddress(state?.from);
}
