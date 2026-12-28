import { describe, expect, it } from "vitest";
import { redactText, redactUrl, sanitize, withoutHome } from "./redact";

describe("keeping secrets out", () => {
	it("masks tokens, codes and verifiers in URLs", () => {
		const u = redactUrl("http://127.0.0.1:43821/callback?code=AQDsecret&state=abc123&other=1");
		expect(u).not.toMatch(/AQDsecret|abc123/);
		expect(u).toContain("other=1");
		expect(redactUrl("/v1/me/player?device_id=1")).toBe("/v1/me/player?device_id=1");
	});

	it("masks secret fields and bearer tokens anywhere in data", () => {
		const out = sanitize({
			access_token: "BQD123",
			refresh_token: "AQB456",
			nested: { code_verifier: "v", headers: { Authorization: "Bearer BQD123" } },
			note: "Bearer abc.def",
			list: [{ token: "x" }],
		});
		const text = JSON.stringify(out);
		expect(text).not.toMatch(/BQD123|AQB456|abc\.def/);
		expect(text).toContain("•••");
		expect(sanitize(new URLSearchParams("grant_type=refresh_token&refresh_token=AQB&client_id=c"))).toEqual({ grant_type: "refresh_token", refresh_token: "•••", client_id: "c" });
	});

	it("masks camelCase secret fields and the desktop sign-in state", () => {
		const text = JSON.stringify(sanitize({ accessToken: "BQD1", refreshToken: "AQB2", codeVerifier: "ver3", clientSecret: "sec4", args: { port: 43821, expectedState: "st5" } }));
		expect(text).not.toMatch(/BQD1|AQB2|ver3|sec4|st5/);
		expect(text).toContain("43821");
	});

	it("masks a secret field whatever its value holds", () => {
		const text = JSON.stringify(sanitize({ token: ["abc1"], code: { value: "abc2" }, authorization: undefined, state: false }));
		expect(text).not.toMatch(/abc1|abc2/);
		expect(sanitize({ state: false })).toEqual({ state: false });
	});

	it("masks secrets inside free text: strings, error messages, fragments and unparseable URLs", () => {
		const text = JSON.stringify(
			sanitize({
				note: "Redirected to http://127.0.0.1:43821/callback?code=AQD1&state=st2",
				header: "Authorization: Bearer BQD3",
				body: '{"access_token": "BQD4", "expires_in": 3600}',
				error: new Error("Token request failed: grant_type=authorization_code&code=AQD5&code_verifier=ver6"),
			}),
		);
		expect(text).not.toMatch(/AQD1|st2|BQD3|BQD4|AQD5|ver6/);
		expect(text).toContain("expires_in");
		expect(text).toContain("grant_type=authorization_code");
		expect(redactUrl("http://[bad?code=AQD7")).not.toContain("AQD7");
		expect(redactUrl("https://app.example/#access_token=BQD8&token_type=Bearer")).not.toContain("BQD8");
	});

	it("masks a secret in an answer cut off before its closing quote", () => {
		for (const text of ['{"access_token":"BQDsecret', '{"access_token":"BQDsecret","refresh_token":"AQsecret\\'])
			expect(redactText(text)).not.toContain("secret");
	});

	it("shows a home folder as ~, so a shared path doesn't carry the account name", () => {
		expect(withoutHome("/home/alice/.local/share/com.kkkermit.spotifystats/listening-history.sqlite3")).toBe("~/.local/share/com.kkkermit.spotifystats/listening-history.sqlite3");
		expect(withoutHome("/Users/Bob Smith/Library/Application Support/x.sqlite3")).toBe("~/Library/Application Support/x.sqlite3");
		expect(withoutHome("C:\\Users\\carol\\AppData\\Roaming\\x.sqlite3")).toBe("~\\AppData\\Roaming\\x.sqlite3");
		expect(withoutHome("D:/Users/dave/x")).toBe("~/x");
		expect(withoutHome("/var/lib/statsify/x")).toBe("/var/lib/statsify/x");
	});

	it("stays fast on crafted text", () => {
		for (const text of ["&a".repeat(50_000), `&${"a".repeat(100_000)}`, `"a"${" ".repeat(100_000)}`, `"code":"${"\\".repeat(100_000)}`, `Bearer${" ".repeat(100_000)}x`]) {
			const started = performance.now();
			redactText(text);
			expect(performance.now() - started).toBeLessThan(200);
		}
	});

	it("copies a value that appears twice instead of calling it a loop", () => {
		const shared = { name: "a" };
		expect(sanitize({ first: shared, second: shared })).toEqual({ first: { name: "a" }, second: { name: "a" } });
	});

	it("keeps data small: long text, long lists, binary and loops are summarised", () => {
		const loop: Record<string, unknown> = { name: "a" };
		loop.self = loop;
		const out = sanitize({ text: "x".repeat(5_000), list: Array.from({ length: 100 }, (_, i) => i), bin: new Uint8Array(2048), loop }) as Record<string, unknown>;
		expect(String(out.text)).toMatch(/… \(5000 chars\)$/);
		expect((out.list as unknown[]).length).toBe(26);
		expect(out.bin).toBe("[Uint8Array, 2048 bytes]");
		expect((out.loop as Record<string, unknown>).self).toBe("[circular]");
	});
});
