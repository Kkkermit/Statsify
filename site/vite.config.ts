import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { groupChanges, parseTags, type Release } from "./releases.ts";

const root = fileURLToPath(new URL(".", import.meta.url));

function git(...args: string[]): string {
	return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

/** The newest releases; none in a clone without tags, where the page links to GitHub Releases. */
function releasesFromGit(): Release[] {
	let tags: ReturnType<typeof parseTags>;
	try {
		// versionsort.suffix makes v1.3.0-beta.1 older than v1.3.0.
		tags = parseTags(
			git(
				"-c",
				"versionsort.suffix=-",
				"tag",
				"--list",
				"v*",
				"--sort=-v:refname",
				"--format=%(refname:short) %(creatordate:iso-strict)",
			),
		);
	} catch {
		return [];
	}
	return tags.slice(0, 6).map((tag, i) => {
		const prerelease = tag.version.includes("-");
		// A full release's changes include those of its pre-releases.
		const previous = tags.slice(i + 1).find((t) => prerelease || !t.version.includes("-"))?.version;
		let subjects: string[] = [];
		if (previous) {
			try {
				subjects = git("log", "--no-merges", "--format=%s", `v${previous}..v${tag.version}`)
					.split("\n")
					.filter(Boolean);
			} catch {
				// A shallow clone may not have the commits between two tags.
			}
		}
		return { ...tag, prerelease, previous, groups: groupChanges(subjects) };
	});
}

/** `virtual:releases`. SITE_RELEASES names a JSON file to use instead (the tests' fixture). */
function releases(): Plugin {
	const id = "virtual:releases";
	return {
		name: "statsify-site-releases",
		resolveId: (source) => (source === id ? `\0${id}` : undefined),
		load(resolved) {
			if (resolved !== `\0${id}`) return undefined;
			const fixture = process.env.SITE_RELEASES;
			const data: Release[] = fixture ? JSON.parse(readFileSync(fixture, "utf8")) : releasesFromGit();
			return `export default ${JSON.stringify(data)};`;
		},
	};
}

/** Content Security Policy, as a <meta> tag because GitHub Pages can't send headers. */
function csp(): Plugin {
	return {
		name: "statsify-site-csp",
		apply: "build",
		transformIndexHtml(html) {
			const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)]
				.filter((m) => !/\bsrc\s*=/i.test(m[1]))
				.map((m) => `'sha256-${createHash("sha256").update(m[2]).digest("base64")}'`);
			const policy = [
				"default-src 'self'",
				`script-src 'self' ${hashes.join(" ")}`,
				"style-src 'self'",
				"img-src 'self' data:",
				"font-src 'self' data:",
				"connect-src 'self'",
				"object-src 'none'",
				"base-uri 'none'",
				"form-action 'none'",
			].join("; ");
			return html.replace("<head>", `<head>\n\t\t<meta http-equiv="Content-Security-Policy" content="${policy}" />`);
		},
	};
}

export default defineConfig({
	root,
	// Relative links, for https://<owner>.github.io/<repository>/.
	base: "./",
	publicDir: false,
	plugins: [releases(), csp()],
	server: { host: "127.0.0.1", port: 5174, strictPort: true },
	preview: { host: "127.0.0.1", port: 4174, strictPort: true },
	build: {
		outDir: "dist",
		emptyOutDir: true,
		target: "es2022",
		assetsInlineLimit: 0,
	},
});
