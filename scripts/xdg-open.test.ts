import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LINK = "https://accounts.spotify.com/authorize?a=1&b=two words;$(exit)";

/** src-tauri/linux/xdg-open, as the AppImage has it, in front of a system's that says how it was started. */
describe.skipIf(process.platform === "win32")("the AppImage's xdg-open", () => {
	let folder = "";
	let appdir = "";
	let system = "";

	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), "statsify-xdg-open-"));
		appdir = join(folder, ".mount_Statsi");
		system = join(folder, "bin");
		mkdirSync(join(appdir, "usr/bin"), { recursive: true });
		mkdirSync(system);
		copyFileSync("src-tauri/linux/xdg-open", join(appdir, "usr/bin/xdg-open"));
		chmodSync(join(appdir, "usr/bin/xdg-open"), 0o755);
	});
	afterEach(() => rmSync(folder, { recursive: true }));

	const open = (env: Record<string, string>) => {
		const path = `${appdir}/usr/bin/:${appdir}/bin/:${system}:/usr/bin:/bin`;
		const program = join(appdir, "usr/bin/xdg-open");
		return spawnSync(program, [LINK], { encoding: "utf8", timeout: 10_000, cwd: appdir, env: { PATH: path, ...env } });
	};

	it("opens the link with the system's, without what leads into the AppImage", () => {
		writeFileSync(join(system, "xdg-open"), '#!/bin/sh\necho "link=$1 in $(pwd)"\nenv\n', { mode: 0o755 });
		const { stdout, status } = open({
			APPDIR: appdir,
			APPIMAGE: "/home/me/Statsify.AppImage",
			LD_LIBRARY_PATH: `${appdir}/usr/lib/:${appdir}/lib64/:`,
			PYTHONHOME: `${appdir}/usr/`,
			XDG_DATA_DIRS: `${appdir}/usr/share:/usr/local/share:/usr/share`,
			DISPLAY: ":0",
			HOME: system,
			NOTE: "a *b",
		});
		expect(status).toBe(0);
		const lines = stdout.split("\n");
		expect(lines).toEqual(
			expect.arrayContaining([
				`link=${LINK} in ${realpathSync(system)}`,
				`PATH=${system}:/usr/bin:/bin`,
				"XDG_DATA_DIRS=/usr/local/share:/usr/share",
				"DISPLAY=:0",
				"NOTE=a *b",
			]),
		);
		expect(stdout).not.toContain(appdir);
		expect(stdout).not.toMatch(/^(APPDIR|APPIMAGE|LD_LIBRARY_PATH|PYTHONHOME)=/m);
	});

	it("gives up rather than open itself for ever", () => {
		expect(open({}).status).toBe(3);
	});
});
