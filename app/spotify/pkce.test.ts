import { describe, expect, it } from "vitest";
import { base64Url, codeChallenge, randomString } from "./pkce";

describe("PKCE", () => {
	it("matches the RFC 7636 test vector", async () => {
		expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
	});

	it("generates verifiers from the unreserved character set", () => {
		const v = randomString(128);
		expect(v).toHaveLength(128);
		expect(v).toMatch(/^[A-Za-z0-9\-._~]+$/);
	});

	it("base64url-encodes without padding", () => {
		expect(base64Url(new Uint8Array([251, 255]).buffer)).toBe("-_8");
	});
});
