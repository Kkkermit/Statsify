import { describe, expect, it } from "vitest";
import { clientIdIn, desktopOs } from "./env";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WINDOWS =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const ANDROID =
	"Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";

describe("desktopOs", () => {
	it("follows the platform the desktop build was made for, whatever the user agent says", () => {
		for (const ua of [MAC, WINDOWS, LINUX, ""]) {
			expect(desktopOs("darwin", ua)).toBe("macos");
			expect(desktopOs("windows", ua)).toBe("windows");
			expect(desktopOs("linux", ua)).toBe("linux");
		}
	});

	it("takes any other platform it is given for Linux", () => {
		expect(desktopOs("freebsd", MAC)).toBe("linux");
	});

	it("without a platform (the end-to-end tests' fake desktop), knows a Mac and Linux by their user agents and assumes Windows otherwise", () => {
		for (const platform of [undefined, ""]) {
			expect(desktopOs(platform, MAC)).toBe("macos");
			expect(desktopOs(platform, LINUX)).toBe("linux");
			expect(desktopOs(platform, WINDOWS)).toBe("windows");
			// Android's says Linux too.
			expect(desktopOs(platform, ANDROID)).toBe("windows");
			expect(desktopOs(platform, "")).toBe("windows");
			// "like Mac OS X" is an iPad's, not a Mac's.
			expect(desktopOs(platform, IPAD)).toBe("windows");
		}
	});
});

describe("clientIdIn", () => {
	const ID = "0123456789abcdef0123456789abcdef";
	const OTHER = "fedcba9876543210fedcba9876543210";

	it("takes the Client ID out of what people copy with it", () => {
		for (const text of [ID, ` ${ID}\n`, `"${ID}"`, `Client ID: ${ID}`, `https://developer.spotify.com/dashboard/${ID}`, `https://developer.spotify.com/dashboard/${ID}/settings?tab=1`]) {
			expect(clientIdIn(text), text).toBe(ID);
		}
	});

	it("leaves anything else as typed: a part of an ID, a longer code, or two codes, one of which may be the secret", () => {
		for (const text of ["", "0123456789", `${ID}0`, `https://developer.spotify.com/dashboard`, `${ID} ${OTHER}`]) {
			expect(clientIdIn(text), text).toBe(text);
		}
	});
});
