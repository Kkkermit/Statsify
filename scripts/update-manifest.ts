/**
 * Writes `latest.json`, what installed copies of Statsify read to learn about a new version
 * (docs/RELEASING.md, src-tauri/src/updates.rs), from the packages of a release and their
 * signatures.
 *
 *   node scripts/update-manifest.ts --list <version>              the packages to sign, a line each
 *   node scripts/update-manifest.ts <version> <folder> <out.json> the manifest for the packages in it
 *
 * Every signature is checked against the key the app was built with: a manifest installed copies
 * would refuse fails the release instead. Without a key in tauri.conf.json, the manifest only
 * announces the version, and the app leads to the download. (UPDATE_KEY names another key: a dry
 * run's own.)
 */
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupChanges, REPOSITORY } from "../site/releases.ts";

interface Manifest {
	version: string;
	notes: string;
	pub_date: string;
	platforms: Record<string, { url: string; signature: string }>;
}

/**
 * The package each kind of install updates with, by the updater's names for them. There is no entry
 * for a system as a whole: a copy installed another way would take it for its own.
 */
export function packagesFor(version: string): Record<string, string> {
	const mac = `Statsify_${version}_universal.app.tar.gz`;
	return {
		"windows-x86_64-nsis": `Statsify_${version}_x64-setup.exe`,
		// Windows Installer only takes numeric versions, so pre-releases have no MSI.
		...(version.includes("-") ? {} : { "windows-x86_64-msi": `Statsify_${version}_x64_en-US.msi` }),
		"linux-x86_64-appimage": `Statsify_${version}_amd64.AppImage`,
		"darwin-aarch64-app": mac,
		"darwin-x86_64-app": mac,
	};
}

/** What Node needs in front of a bare Ed25519 key (RFC 8410). */
const ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** As strict as the app, which refuses the line breaks, spaces and missing padding that Node skips over. */
const isBase64 = (text: string) => Buffer.from(text, "base64").toString("base64") === text;

/** The lines of a minisign file, which Tauri's keys and signatures hold as base64. */
const minisignLines = (base64: string) => Buffer.from(base64, "base64").toString("utf8").split("\n");

/**
 * Checks a package's minisign signature as the app will: made by `publicKey`, over this file, and
 * for this version (which stops an older signed package from passing for the new one). Throws why not.
 */
export function checkSignature(file: Buffer, signature: string, publicKey: string, version: string): void {
	if (!isBase64(publicKey)) throw new Error("can't be checked: the app's public key isn't base64 on one line");
	const key = Buffer.from(minisignLines(publicKey)[1] ?? "", "base64");
	const [, signed = "", trustedLine = "", global = ""] = minisignLines(signature);
	const bytes = Buffer.from(signed, "base64");
	const complete = key.length === 42 && bytes.length === 74 && trustedLine.startsWith("trusted comment: ");
	if (!complete || !isBase64(signature)) {
		throw new Error("isn't a signature");
	}
	if (!key.subarray(2, 10).equals(bytes.subarray(2, 10))) throw new Error("is signed by another key than the app's");
	// "ED": the signature is over the file's BLAKE2b hash; "Ed", the older kind, is over the file.
	const message = bytes.toString("latin1", 0, 2) === "ED" ? createHash("blake2b512").update(file).digest() : file;
	const spki = createPublicKey({ key: Buffer.concat([ED25519_PREFIX, key.subarray(10)]), format: "der", type: "spki" });
	if (!verify(null, message, spki, bytes.subarray(10))) throw new Error("doesn't match its signature");
	const comment = trustedLine.slice("trusted comment: ".length);
	const both = Buffer.concat([bytes.subarray(10), Buffer.from(comment)]);
	if (!verify(null, both, spki, Buffer.from(global, "base64"))) throw new Error("has a signature that was altered");
	const signedVersion = comment.split("\t").find((part) => part.startsWith("version:"));
	if (signedVersion !== `version:${version}`) throw new Error(`isn't signed as ${version}`);
}

/** How many changes of each kind the app lists: the ones people notice. The release's page has them all. */
const NOTES: Record<string, number> = { "New features": 20, "Bug fixes": 10, Performance: 5 };

/** Release notes from commit subjects, newest first: a title on a line of its own, "- " before each change. */
export function notesFrom(subjects: string[]): string {
	return groupChanges(subjects)
		.filter(({ title }) => title in NOTES)
		.map(({ title, changes }) =>
			[title, ...changes.slice(0, NOTES[title]).map((change) => `- ${change.text.replaceAll("`", "")}`)].join("\n"),
		)
		.join("\n\n");
}

export function buildManifest(
	version: string,
	notes: string,
	date: Date,
	publicKey: string,
	read: (file: string) => Buffer,
): Manifest {
	const platforms: Manifest["platforms"] = {};
	if (publicKey) {
		for (const [platform, file] of Object.entries(packagesFor(version))) {
			const signature = read(`${file}.sig`).toString("utf8").trim();
			try {
				checkSignature(read(file), signature, publicKey, version);
			} catch (err) {
				throw new Error(`${file} ${err instanceof Error ? err.message : String(err)}`, { cause: err });
			}
			platforms[platform] = { url: `${REPOSITORY}/releases/download/v${version}/${file}`, signature };
		}
	}
	return { version, notes, pub_date: date.toISOString(), platforms };
}

/** The commits since the last full release: a full release counts from the one before it, over any pre-releases. */
function subjectsSince(version: string): string[] {
	const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
	const previous = git("tag", "--merged", "HEAD", "--sort=-v:refname", "v*").find(
		(tag) => tag !== `v${version}` && (version.includes("-") || !tag.includes("-")),
	);
	return previous ? git("log", "--no-merges", "--format=%s", `${previous}..HEAD`) : [];
}

function main(args: string[]): void {
	if (args[0] === "--list" && args[1]) {
		console.log([...new Set(Object.values(packagesFor(args[1])))].join("\n"));
		return;
	}
	const [version, folder, out] = args;
	if (!version || !folder || !out) {
		console.error("Usage: node scripts/update-manifest.ts <version> <folder> <out.json>   (or --list <version>)");
		process.exit(1);
	}
	const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
	const publicKey: string = process.env.UPDATE_KEY ?? config.plugins.updater.pubkey;
	const manifest = buildManifest(version, notesFrom(subjectsSince(version)), new Date(), publicKey, (file) => {
		const path = join(folder, file);
		if (!existsSync(path)) throw new Error(`${file} is missing from ${folder}`);
		return readFileSync(path);
	});
	writeFileSync(out, `${JSON.stringify(manifest, null, "\t")}\n`);
	const packages = Object.keys(manifest.platforms).length;
	console.log(
		packages ? `${out}: ${version}, for ${packages} kinds of install.` : `${out}: announces ${version} only.`,
	);
}

if (import.meta.main) main(process.argv.slice(2));
