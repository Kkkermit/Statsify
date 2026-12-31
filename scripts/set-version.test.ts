import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const FILES = [
	"package.json",
	"package-lock.json",
	"src-tauri/tauri.conf.json",
	"src-tauri/Cargo.toml",
	"src-tauri/Cargo.lock",
];

describe("set-version", () => {
	let folder = "";
	const path = (file: string) => join(folder, file);
	const read = () => FILES.map((file) => readFileSync(path(file), "utf8"));
	const edit = (file: string, change: (text: string) => string) =>
		writeFileSync(path(file), change(readFileSync(path(file), "utf8")));
	const run = (...args: string[]) => {
		const { status, stdout, stderr } = spawnSync(process.execPath, [path("scripts/set-version.mjs"), ...args], {
			encoding: "utf8",
		});
		return { status, out: stdout.trim(), err: stderr.trim() };
	};

	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), "statsify-version-"));
		mkdirSync(path("src-tauri"));
		mkdirSync(path("scripts"));
		for (const file of [...FILES, "scripts/set-version.mjs"]) cpSync(file, path(file));
	});
	afterEach(() => rmSync(folder, { recursive: true }));

	it("changes the version in every place, and nothing else", () => {
		const old = run("--print").out;
		const before = read();
		expect(run("--check", old).status).toBe(0);
		expect(run("v12.34.56").status).toBe(0);
		expect(run("--check", "v12.34.56")).toEqual({ status: 0, out: "Version 12.34.56 everywhere.", err: "" });
		const after = read();
		for (const [i, text] of after.entries()) {
			const changed = text.split("\n").filter((line, n) => line !== before[i].split("\n")[n]);
			expect(changed, FILES[i]).toHaveLength(FILES[i] === "package-lock.json" ? 2 : 1);
			expect(changed.every((line) => line.includes('"12.34.56"'))).toBe(true);
		}
		expect(run(old).status).toBe(0);
		expect(read()).toEqual(before);
	});

	it("works on files checked out with Windows line endings", () => {
		for (const file of FILES) edit(file, (text) => text.replaceAll("\n", "\r\n"));
		expect(run("--check", run("--print").out).status).toBe(0);
		expect(run("2.0.0-beta.1").status).toBe(0);
		expect(run("--check", "2.0.0-beta.1").status).toBe(0);
	});

	it("changes nothing when one of the files has no version to change", () => {
		edit("src-tauri/Cargo.lock", (text) => text.replace('name = "spotify-stats"', 'name = "renamed"'));
		const before = read();
		expect(run("9.9.9")).toEqual({
			status: 1,
			out: "",
			err: "Couldn't find the version in src-tauri/Cargo.lock. Nothing was changed.",
		});
		expect(read()).toEqual(before);
	});

	it("refuses what isn't a version, and says which places differ", () => {
		const before = read();
		for (const args of [[], ["1.2"], ["latest"], ["1.2.3; rm"]]) expect(run(...args).err).toMatch(/^Usage: /);
		expect(read()).toEqual(before);
		const old = run("--print").out;
		edit("src-tauri/tauri.conf.json", (text) => text.replace(`"${old}"`, '"0.0.1"'));
		expect(run("--check", old)).toMatchObject({
			status: 1,
			err: expect.stringContaining("NO  src-tauri/tauri.conf.json: 0.0.1"),
		});
	});
});
