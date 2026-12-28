import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { downloadsFor } from "../site/releases.ts";
import { buildManifest, checkSignature, notesFrom, packagesFor } from "./update-manifest.ts";

/** A signature made by Tauri's own signer, with a key made for this test. */
const TAURI = {
	version: "9.9.9",
	file: Buffer.from("a new Statsify"),
	publicKey:
		"dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEJFMDU1OTA0QjZFOTQ4MTUKUldRVlNPbTJCRmtGdm82T0ZMUm9CcStKTWhVYkFUUjdhUUNsVERTYld0dkpNTkZ5NmdrYkRkOCsK",
	signature:
		"dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRVlNPbTJCRmtGdm1Hb3hITUZ1TEE1bUNYK2VDdllFVkt3SjBhRzlMWGlzTFlRa0hFcFlVVDVlcCtrNlNKUzY5YnN0TTQ1eUhieTR5MFB4ejRmajV0TlpmZTI0UVBMa0FFPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NDY1NDg1CWZpbGU6U3RhdHNpZnlfOS45LjlfdGVzdC5iaW4JdmVyc2lvbjo5LjkuOQpsL1NhWkEzNzFaNHJEVy91NnVUZzJmOEEvZkZLN1Vrc3IzYzJCdjVZOVRvMWNqRFE1NUhtYlYrbktoQmJhd3NPdkpmdHFQUE55bHIzb3hsbHNUUXVEUT09Cg==",
};

const base64 = (text: string) => Buffer.from(text).toString("base64");

/** A signer like Tauri's (minisign's format). */
function signer() {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	const id = Buffer.from("12345678");
	const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12);
	const key = Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64");
	return {
		publicKey: base64(`untrusted comment: minisign public key\n${key}\n`),
		sign(file: Buffer, version: string) {
			const signature = sign(null, createHash("blake2b512").update(file).digest(), privateKey);
			const comment = `timestamp:1\tfile:x\tversion:${version}`;
			const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey);
			const line = Buffer.concat([Buffer.from("ED"), id, signature]).toString("base64");
			return base64(`untrusted comment: x\n${line}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`);
		},
	};
}

describe("checkSignature", () => {
	const check = (change: Partial<typeof TAURI> = {}) => {
		const { file, signature, publicKey, version } = { ...TAURI, ...change };
		checkSignature(file, signature, publicKey, version);
	};
	const altered = (change: (text: string) => string) =>
		base64(change(Buffer.from(TAURI.signature, "base64").toString()));

	it("accepts what Tauri's signer signed", () => expect(() => check()).not.toThrow());

	it.each([
		["another file", { file: Buffer.from("a new Statsify!") }, "doesn't match its signature"],
		["another key", { publicKey: signer().publicKey }, "is signed by another key than the app's"],
		["another version", { version: "9.9.10" }, "isn't signed as 9.9.10"],
		[
			"a version changed after signing",
			{ version: "9.9.8", signature: altered((text) => text.replace("version:9.9.9", "version:9.9.8")) },
			"has a signature that was altered",
		],
		["no signature", { signature: "" }, "isn't a signature"],
		["no key", { publicKey: "" }, "isn't a signature"],
		// The app reads neither, though Node does.
		["a key pasted with its line break", { publicKey: `${TAURI.publicKey}\n` }, "the app's public key isn't base64"],
		["a signature with a space in it", { signature: TAURI.signature.replace("K", "K ") }, "isn't a signature"],
	])("refuses %s", (_, change, reason) => expect(() => check(change)).toThrow(reason));
});

describe("buildManifest", () => {
	const date = new Date("2027-01-12T09:00:00Z");
	const key = signer();
	const release = (version: string, signedAs = version) => {
		const files = new Map<string, Buffer>();
		for (const name of Object.values(packagesFor(version))) {
			files.set(name, Buffer.from(name));
			files.set(`${name}.sig`, Buffer.from(`${key.sign(Buffer.from(name), signedAs)}\n`));
		}
		return (name: string) => files.get(name)!;
	};

	it("lists every package with its address on the release and its signature", () => {
		const { platforms, ...rest } = buildManifest("1.7.0", "Notes", date, key.publicKey, release("1.7.0"));
		expect(rest).toEqual({ version: "1.7.0", notes: "Notes", pub_date: "2027-01-12T09:00:00.000Z" });
		expect(Object.keys(platforms).sort()).toEqual([
			"darwin-aarch64-app",
			"darwin-x86_64-app",
			"linux-x86_64-appimage",
			"windows-x86_64-msi",
			"windows-x86_64-nsis",
		]);
		expect(platforms["linux-x86_64-appimage"].url).toBe(
			"https://github.com/Kkkermit/Statsify/releases/download/v1.7.0/Statsify_1.7.0_amd64.AppImage",
		);
		expect(platforms["linux-x86_64-appimage"].signature).toMatch(/^[A-Za-z0-9+/=]+$/);
	});

	it("fails the release over one package the app would refuse", () => {
		expect(() => buildManifest("1.7.0", "", date, key.publicKey, release("1.7.0", "1.6.0"))).toThrow(
			"Statsify_1.7.0_x64-setup.exe isn't signed as 1.7.0",
		);
	});

	it("only announces the version while the app has no key", () => {
		const read = () => expect.fail("read a package");
		expect(buildManifest("1.7.0", "", date, "", read).platforms).toEqual({});
	});
});

describe("packagesFor", () => {
	it("has no MSI for a pre-release", () => {
		expect(Object.keys(packagesFor("1.7.0-beta.1"))).not.toContain("windows-x86_64-msi");
	});

	it("names the files as the website's downloads do", () => {
		const { windows, linux } = downloadsFor({ version: "1.7.0", date: "", prerelease: false, groups: [] });
		const offered = [...windows, ...linux].map((download) => download.file);
		const packages = Object.values(packagesFor("1.7.0")).filter((file) => !file.endsWith(".app.tar.gz"));
		expect(offered).toEqual(expect.arrayContaining(packages));
	});
});

describe("notesFrom", () => {
	it("keeps what people notice, a title then its changes", () => {
		expect(
			notesFrom([
				"feat(desktop): update in the app (#80)",
				"fix: say `Mac` on a Mac",
				"docs: split the README",
				"chore(release): 1.7.0",
			]),
		).toBe("New features\n- Update in the app\n\nBug fixes\n- Say Mac on a Mac");
	});

	it("lists only so many of each kind", () => {
		const notes = notesFrom(Array.from({ length: 50 }, (_, i) => `fix: bug ${i}`));
		expect(notes.split("\n- ")).toHaveLength(11);
	});
});
