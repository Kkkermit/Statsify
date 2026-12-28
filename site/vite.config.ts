import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath, type Plugin } from "vite";
import { docPage, homeHelp, isPage, pagePath, partials, searchEntries, webpSize, type Files } from "./pages.ts";
import { groupChanges, parseTags, type Release } from "./releases.ts";

const root = normalizePath(fileURLToPath(new URL(".", import.meta.url)));
const repository = path.posix.join(root, "..");

function git(...args: string[]): string {
	return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

/**
 * The newest releases from the repository's version tags, each with the pull requests merged since
 * the release before it. A clone without tags (or without git) gives none, and the page then links
 * to GitHub Releases instead.
 */
function releasesFromGit(): Release[] {
	let tags: ReturnType<typeof parseTags>;
	try {
		// versionsort.suffix sorts v1.3.0-beta.1 before v1.3.0, not after it.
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
		// A full release counts from the full release before it, over any pre-releases between.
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

/** `import releases from "virtual:releases"`. SITE_RELEASES names a JSON file to use instead (the tests' fixture). */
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

/** The text of every file with this extension directly in a folder, by name. */
function readFolder(folder: string, extension: string): Record<string, string> {
	const names = readdirSync(folder).filter((f) => f.endsWith(extension));
	return Object.fromEntries(
		names.map((f) => [f.slice(0, -extension.length), readFileSync(path.join(folder, f), "utf8")]),
	);
}

function readFiles(): Files {
	const inRepository = (file: string) => path.join(repository, file);
	return {
		docs: readFolder(inRepository("docs"), ".md"),
		partials: readFolder(path.join(root, "partials"), ".html"),
		kind: (file) => {
			const stat = statSync(inRepository(file), { throwIfNoEntry: false });
			return stat ? (stat.isDirectory() ? "directory" : "file") : null;
		},
		imageSize: (file) => webpSize(readFileSync(inRepository(file))),
	};
}

/**
 * The documentation: a page for each user document in docs/, the home page's help from the same
 * files, and `virtual:docs-search`, what the home page's search looks through. The pages have no
 * file in site/: they are made as they are asked for.
 */
function docs(): Plugin {
	const search = "virtual:docs-search";
	const names = readdirSync(path.join(repository, "docs"))
		.filter((f) => f.endsWith(".md"))
		.map((f) => f.slice(0, -3))
		.filter(isPage);
	const pages = new Map(names.map((name) => [path.posix.join(root, pagePath(name)), name]));
	return {
		name: "statsify-site-docs",
		config: () => ({ build: { rolldownOptions: { input: [path.posix.join(root, "index.html"), ...pages.keys()] } } }),
		resolveId(source) {
			if (source === search) return `\0${search}`;
			return pages.has(normalizePath(source)) ? normalizePath(source) : undefined;
		},
		load(id) {
			if (id === `\0${search}`) return `export default ${JSON.stringify(searchEntries(readFiles()))};`;
			const name = pages.get(id);
			return name === undefined ? undefined : docPage(name, readFiles());
		},
		transformIndexHtml: {
			order: "pre",
			handler(html, { filename }) {
				if (normalizePath(filename) !== path.posix.join(root, "index.html")) return html;
				const files = readFiles();
				const parts: Record<string, string> = { ...partials(files, ""), ...homeHelp(files) };
				return html.replace(/<!-- (?:partial|help): (\w+) -->/g, (_, name: string) => {
					if (!(name in parts)) throw new Error(`site/index.html asks for a part that doesn't exist: ${name}`);
					return parts[name];
				});
			},
		},
		configureServer(server) {
			server.watcher.add([path.join(repository, "docs"), path.join(root, "partials")]);
			server.watcher.on("change", (file) => {
				if (/[\\/](docs|partials)[\\/][^\\/]+\.(md|html)$/.test(file)) server.ws.send({ type: "full-reload" });
			});
			server.middlewares.use((request, response, next) => {
				const url = (request.url ?? "").split(/[?#]/)[0].replace(/^\/docs\/$/, "/docs/index.html");
				const name = pages.get(path.posix.join(root, url));
				if (name === undefined) return next();
				server.transformIndexHtml(url, docPage(name, readFiles())).then((html) => {
					response.setHeader("Content-Type", "text/html");
					response.end(html);
				}, next);
			});
		},
	};
}

/**
 * GitHub Pages can't send headers, so the policy is a <meta> tag: the page's own files only, and its
 * one inline script allowed by its hash.
 */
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
	// Relative links, so the site works at https://<owner>.github.io/<repository>/ or anywhere else.
	base: "./",
	publicDir: false,
	plugins: [releases(), docs(), csp()],
	server: { host: "127.0.0.1", port: 5174, strictPort: true },
	preview: { host: "127.0.0.1", port: 4174, strictPort: true },
	build: {
		outDir: "dist",
		emptyOutDir: true,
		target: "es2022",
		assetsInlineLimit: 0,
	},
});
