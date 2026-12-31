import { describe, expect, it } from "vitest";
import { compactData, redactText, redactUrl, sanitize, withoutHome } from "./redact";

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
		const pieces = ["&a", "a", " ", "\\", "%25", "%3D", "-eyJ", "a.", "a@", "a@b.", "//a", "a=", "code=", "code:", "token:", 'token="', "/home/a", "\\Users\\", "user:", "Unexpected token x, ", "Bearer ", "AQ", "%22a%22", "%3Fcode"];
		const crafted = pieces.flatMap((piece) => ["", '"', "token", "@=/home/%3D", "Bearer"].map((start) => `${start}${piece.repeat(100_000 / piece.length)}`));
		for (const text of [...crafted, `"a"${" ".repeat(100_000)}`, `"code":"${"\\".repeat(100_000)}`]) {
			const started = performance.now();
			redactText(text);
			expect(performance.now() - started, text.slice(0, 20)).toBeLessThan(200);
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

describe("secrets and names in odd places", () => {
	const SECRET = "s3cretV4lue";
	/** As long and as random as Spotify's own. */
	const TOKEN = `BQD${"aB3_-x9Zk".repeat(16)}`;
	const twice = encodeURIComponent(encodeURIComponent(`http://127.0.0.1/callback?code=${SECRET}`));

	it.each([
		["after a space", `refresh failed with access_token=${SECRET}`],
		["after a colon", `access_token: ${SECRET}`],
		["in single quotes", `{'access_token': '${SECRET}'}`],
		["in JSON inside JSON", JSON.stringify(JSON.stringify({ access_token: SECRET }))],
		["in JSON inside JSON inside JSON", JSON.stringify(JSON.stringify(JSON.stringify({ refresh_token: SECRET })))],
		["in an Authorization header", `Authorization: Basic ${SECRET}`],
		["in a Cookie header", `Cookie: theme=dark; sp_dc=${SECRET}; other=${SECRET}`],
		["in a Set-Cookie header", `set-cookie: sid=${SECRET}; Path=/`],
		["in a URL inside another's query", `/login?next=${encodeURIComponent(`http://127.0.0.1/callback?code=${SECRET}&state=${SECRET}`)}`],
		["in one encoded twice", `/login?next=${twice}`],
		["as a URL's password", `at https://sam:${SECRET}@example.com/x`],
	])("masks a secret %s", (_, text) => {
		expect(redactText(text)).not.toContain(SECRET);
		expect(redactUrl(text)).not.toContain(SECRET);
		expect(JSON.stringify(sanitize({ text }))).not.toContain(SECRET);
	});

	it.each<[string, unknown]>([
		["named x-access-token", { "x-access-token": SECRET }],
		["named oauthToken", { oauthToken: SECRET }],
		["named api_key", { api_key: SECRET }],
		["named sp_dc", { sp_dc: SECRET }],
		["named secret", { secret: SECRET }],
		["named pkceVerifier", { pkceVerifier: SECRET }],
		["in header pairs", [["authorization", `Basic ${SECRET}`], ["cookie", SECRET]]],
		["in a header given by name and value", { name: "Authorization", value: SECRET }],
		["in Headers", new Headers({ authorization: SECRET })],
		["in a Map", new Map([["token", SECRET]])],
		["in a field's name", { [`/callback?code=${SECRET}`]: 1 }],
		["in an error's cause", new Error("Refused", { cause: { token: SECRET } })],
	])("masks a secret %s", (_, data) => {
		expect(JSON.stringify(sanitize(data))).not.toContain(SECRET);
		expect(JSON.stringify(sanitize(data))).toContain("•••");
	});

	it("masks a token on its own, wherever it turns up", () => {
		const named = new Error("x");
		named.name = `Bad ${TOKEN}`;
		for (const data of [[TOKEN], `refused ${TOKEN}, sorry`, `/callback/${TOKEN}`, { [TOKEN]: 1 }, named, "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"])
			expect(JSON.stringify(sanitize(data))).not.toMatch(/aB3_-x9Zk|eyJ/);
	});

	it("masks what a JSON error quotes of the text it was given", () => {
		const parse = (text: string) => {
			try {
				JSON.parse(text);
			} catch (err) {
				return JSON.stringify(sanitize(err));
			}
			return "";
		};
		expect(parse("BQDabcdefgh")).toMatch(/Unexpected token 'B', ••• is not valid JSON/);
		// WebKit's words for it.
		expect(redactText('JSON Parse error: Unexpected identifier "BQDabcdefgh"')).not.toContain("BQDabc");
	});

	it("masks who someone is: addresses, Spotify accounts and the names of devices", () => {
		expect(redactText("Signed in as sam.smith+music@example.co.uk")).toBe("Signed in as •••");
		expect(redactUrl("/users/sam%40example.com/playlists")).toBe("/users/•••/playlists");
		expect(redactText("spotify:user:31xyz:playlist:abc")).toBe("spotify:user:•••:playlist:abc");
		expect(sanitize({ display_name: "Sam", id: "31xyz", type: "user", uri: "spotify:user:31xyz", images: [{ url: "https://i.scdn.co/31xyz" }] })).toEqual({ display_name: "•••", id: "•••", type: "user", uri: "•••", images: "•••" });
		expect(sanitize({ device: { is_active: true, name: "Sam's iPhone", type: "Smartphone" } })).toEqual({ device: { is_active: true, name: "•••", type: "Smartphone" } });
		expect(redactText('{"display_name":"Sam Smith","email":"x"}')).toBe('{"display_name":"•••","email":"•••"}');
	});

	it.each([
		["Couldn't open /home/alice/.local/share/x.sqlite3: locked", "Couldn't open ~/.local/share/x.sqlite3: locked"],
		["Couldn't open C:\\Users\\Alice Smith\\AppData\\x", "Couldn't open ~\\AppData\\x"],
		['{"path":"C:\\\\Users\\\\alice\\\\AppData"}', '{"path":"~\\\\AppData"}'],
		["at f (file:///C:/Users/alice/app.js:1:2)", "at f (file:~/app.js:1:2)"],
		["at f (http://127.0.0.1:5173/@fs/home/alice/app/x.ts:1:2)", "at f (http://127.0.0.1:5173/@fs~/app/x.ts:1:2)"],
		["\\\\wsl$\\Ubuntu\\home\\alice\\x", "\\\\wsl$\\Ubuntu~\\x"],
	])("shows the home folder in %s as ~", (text, shown) => {
		expect(redactText(text)).toBe(shown);
	});

	it("leaves what isn't secret readable", () => {
		for (const text of [
			"GET https://api.spotify.com/v1/playlists/37i9dQZF1DXcBWIGoYBM5M/items?limit=50&offset=100 → 200",
			"error code: 404, state: paused, no token, keyboard focus",
			"spotify:playlist:37i9dQZF1DXcBWIGoYBM5M",
			"Loaded 12,345 saved plays",
			"No route matches /@user/home",
		])
			expect(redactText(text)).toBe(text);
		expect(sanitize({ snapshot_id: "MTIsYWJj", token_type: "Bearer", keys: ["ss.auth"], state: true })).toEqual({ snapshot_id: "MTIsYWJj", token_type: "Bearer", keys: ["ss.auth"], state: true });
	});

	it("shows values that have no fields, and keeps going past one that can't be read", () => {
		expect(
			sanitize({
				when: new Date(0),
				link: new URL("https://example.com/?code=x"),
				list: new Set([1, 2]),
				file: new File(["x"], "sam-export.zip"),
				get broken() {
					throw new Error("no");
				},
				after: 1,
			}),
		).toEqual({ when: "1970-01-01T00:00:00.000Z", link: "https://example.com/?code=•••", list: [1, 2], file: "[File, 1 bytes]", broken: "[unreadable]", after: 1 });
		const failure = Object.assign(new Error("Refused"), { status: 403, code: "premium_required", token: SECRET });
		expect(sanitize(failure)).toMatchObject({ name: "Error", message: "Refused", status: 403, code: "premium_required" });
		expect(JSON.stringify(sanitize(failure))).not.toContain(SECRET);
	});

	it("doesn't let a field named __proto__ become the copy's prototype", () => {
		const copy = sanitize(JSON.parse('{"__proto__": {"polluted": 1}}')) as Record<string, unknown>;
		expect(copy.polluted).toBeUndefined();
		expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
	});

	it("gives up on data too wide to hold quickly", () => {
		let wide: unknown = { leaf: "x".repeat(50) };
		for (let depth = 0; depth < 6; depth++) wide = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, wide]));
		const started = performance.now();
		expect(String(compactData(wide)).length).toBeLessThan(8_100);
		expect(performance.now() - started).toBeLessThan(200);
	});
});
