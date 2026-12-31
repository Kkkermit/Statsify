import { describe, expect, it } from "vitest";
import { pageAddress } from "./askedPage";

describe("pageAddress", () => {
	it("keeps the path, search and hash of a page of the app", () => {
		for (const page of ["/streams?range=custom&from=2024-01-01&to=2024-02-01", "/settings#layout", "/playlist/37i9dQ", "/search?q=a%2Fb%20c", "/no-such-page"]) {
			expect(pageAddress(page)).toBe(page);
		}
	});

	it("refuses other sites, the sign-in's own pages and anything that isn't an address", () => {
		const refused = [
			"https://evil.example/streams",
			"//evil.example",
			"/\\evil.example",
			"/\t/evil.example",
			"/x/..//evil.example",
			"javascript:alert(1)",
			"streams",
			"/callback?code=a&state=b",
			"/Callback/",
			"/setup",
			"/",
			"/?x=1",
			"",
			`/search?q=${"a".repeat(3_000)}`,
			null,
			undefined,
			42,
			{ pathname: "/streams" },
		];
		for (const value of refused) expect(pageAddress(value), String(value).slice(0, 40)).toBeNull();
	});
});
