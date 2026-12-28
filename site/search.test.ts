import { describe, expect, it } from "vitest";
import { searchable, wordsOf } from "./search";

/** Whether searching for `query` finds `text`. */
const finds = (query: string, text: string) => wordsOf(query).every((w) => searchable(text).includes(w));

describe("the home page's search", () => {
	it("finds words typed or pasted with other quotes, marks, case and accents", () => {
		for (const query of [
			"can’t be opened",
			"can't be opened",
			"cant be opened",
			"“is damaged and can’t be opened”",
			"DAMAGED?",
			"damaged, opened!",
			"dámaged",
		]) {
			expect(finds(query, 'macOS says Statsify "is damaged and can\'t be opened"'), query).toBe(true);
		}
		expect(finds("Redirect-URI", "Your app's Redirect URIs")).toBe(true);
	});

	it("finds a hyphenated word written any way", () => {
		for (const query of ["sign-in", "sign in", "signin", "sign‑in"]) {
			expect(finds(query, "Spotify sign-in was cancelled."), query).toBe(true);
			if (query !== "signin") expect(finds(query, "Sign in again"), query).toBe(true);
		}
		expect(finds("AppImage", "The .AppImage file")).toBe(true);
	});

	it("keeps addresses and versions whole", () => {
		expect(finds("127.0.0.1", "http://127.0.0.1:43821/callback.")).toBe(true);
		expect(finds("127.0.0.1", "127 plays, 0 skips and 0 likes in 1 day")).toBe(false);
		expect(finds("http://127.0.0.1:43821/callback", "Use http://127.0.0.1:43821/callback, exactly.")).toBe(true);
		expect(finds("INVALID_CLIENT", '"INVALID_CLIENT: Invalid client"')).toBe(true);
	});

	it("looks for a question's subject, not its small words", () => {
		expect(wordsOf("How do I update it?")).toEqual(["update"]);
		expect(wordsOf("What’s a Client ID?")).toEqual(["client", "id"]);
		expect(wordsOf("is it")).toEqual(["is", "it"]);
		expect(wordsOf(" ?! ")).toEqual([]);
	});

	it("knows American spelling, and logging in for signing in", () => {
		expect(finds("change the color", "Change the accent colour")).toBe(true);
		expect(finds("login", "Spotify sign-in was cancelled.")).toBe(true);
		expect(wordsOf("constructor")).toEqual(["constructor"]);
	});

	it("answers a long paste at once", () => {
		const start = performance.now();
		wordsOf("a-".repeat(50_000));
		searchable("-".repeat(50_000) + "a".repeat(50_000));
		expect(performance.now() - start).toBeLessThan(1_000);
	});
});
