import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { headingsOf, parse } from "../site/markdown.ts";
import { homeHelp, isPage, menuOf, REPOSITORY, webpSize, WEBSITE, type Files } from "../site/pages.ts";

/**
 * Links between the documents, and to them from the app, the website, the issue templates and the
 * workflows, go stale silently when a file or a heading is renamed. This follows every one of them.
 */

const root = process.cwd();
const SKIP = [
	"node_modules",
	".git",
	".claude",
	"target",
	"dist",
	"dist-test",
	"test-results",
	"playwright-report",
	"gen",
	"coverage",
];

function filesIn(folder: string): string[] {
	return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
		if (SKIP.includes(entry.name)) return [];
		const path = relative(root, join(root, folder, entry.name))
			.split(sep)
			.join("/");
		return entry.isDirectory() ? filesIn(path) : [path];
	});
}

const files = filesIn(".");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const kind = (path: string) => {
	const stat = statSync(join(root, path), { throwIfNoEntry: false });
	return stat ? (stat.isDirectory() ? ("directory" as const) : ("file" as const)) : null;
};
const markdown = files.filter((f) => f.endsWith(".md"));
const source = files.filter(
	(f) => /\.(ts|tsx|rs|html|css|yml|json|toml|nsh|mjs|md)$/.test(f) && f !== "package-lock.json",
);

const anchors = new Map<string, Set<string>>();
function anchorsOf(path: string): Set<string> {
	let ids = anchors.get(path);
	if (!ids) anchors.set(path, (ids = new Set(headingsOf(parse(read(path))).map((h) => h.id))));
	return ids;
}

/** Why a path in the repository, with or without an anchor, leads nowhere, or null. */
function wrong(path: string, hash: string): string | null {
	const found = kind(path || ".");
	if (!found) return `${path} doesn't exist`;
	if (!hash) return null;
	const document = found === "directory" ? posix.join(path, "README.md") : path;
	if (!document.endsWith(".md")) return null; // Lines of code on GitHub (#L10).
	return anchorsOf(document).has(decodeURIComponent(hash)) ? null : `${document} has no heading #${hash}`;
}

function hrefsIn(text: string): string[] {
	const hrefs: string[] = [];
	const visit = (tokens: unknown): void => {
		if (!tokens || typeof tokens !== "object") return;
		const token = tokens as { type?: string; href?: string; text?: string };
		if ((token.type === "link" || token.type === "image") && token.href) hrefs.push(token.href);
		if (token.type === "html")
			for (const m of (token.text ?? "").matchAll(/\b(?:href|src)="([^"]*)"/g)) hrefs.push(m[1]);
		for (const value of Object.values(tokens)) if (value && typeof value === "object") visit(value);
	};
	visit(parse(text));
	return hrefs;
}

/** Every address of one kind in the source files, without the punctuation that ends a sentence. */
function addresses(pattern: RegExp): { file: string; address: string }[] {
	return source.flatMap((file) =>
		[...read(file).matchAll(pattern)].map((m) => ({ file, address: m[0].replace(/[.,;:]+$/, "") })),
	);
}

const linksTo = (...starts: string[]) =>
	addresses(/https:\/\/[^\s"'<>)`\\]+/g).filter(({ address }) => starts.some((start) => address.startsWith(start)));

describe("links to the documentation", () => {
	it("between Markdown files lead to a file, and to a heading in it", () => {
		const broken: string[] = [];
		let checked = 0;
		for (const file of markdown) {
			for (const href of hrefsIn(read(file))) {
				if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
				checked++;
				const [path, hash = ""] = href.split("#");
				const why = wrong(path ? posix.normalize(posix.join(dirname(file), path)) : file, hash);
				if (why) broken.push(`${file}: ${href} (${why})`);
			}
		}
		expect(broken).toEqual([]);
		expect(checked).toBeGreaterThan(100);
	});

	it("by their address on GitHub lead to a file, and to a heading in it", () => {
		const broken: string[] = [];
		// The release workflow writes the repository's name as a variable.
		const here = [REPOSITORY, "https://github.com/${GITHUB_REPOSITORY}"];
		const links = linksTo(...here.flatMap((url) => [`${url}/blob/main`, `${url}/tree/main`, `${url}#`]));
		for (const { file, address } of links) {
			const [url, hash = ""] = address.split("#");
			// GitHub's own name for where the README starts.
			if (address === `${REPOSITORY}#readme`) continue;
			const why = wrong(url.split(/\/(?:blob|tree)\/main\/?/)[1] ?? "", hash);
			if (why) broken.push(`${file}: ${address} (${why})`);
		}
		expect(broken).toEqual([]);
		expect(links.length).toBeGreaterThan(5);
	});

	it("on the website lead to a page, and to a place on it", () => {
		const name = (path: string) => /([^/]+)\.\w+$/.exec(path)?.[1] ?? "";
		const inFolder = (folder: string, extension: string) =>
			Object.fromEntries(
				files.filter((f) => dirname(f) === folder && f.endsWith(extension)).map((f) => [name(f), read(f)]),
			);
		const site: Files = {
			docs: inFolder("docs", ".md"),
			partials: inFolder("site/partials", ".html"),
			kind,
			imageSize: (path) => webpSize(readFileSync(join(root, path))),
		};
		expect(menuOf(site.docs).flatMap((g) => g.pages).length).toBeGreaterThan(5);

		const help = homeHelp(site);
		const home = read("site/index.html") + site.partials.icons + Object.values(help).join("");
		const homeIds = new Set([...home.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
		const whyNot = (address: string): string | null => {
			const [path, hash = ""] = address.split("#");
			if (!path) return !hash || homeIds.has(hash) ? null : `the home page has no #${hash}`;
			const page = /^docs\/(?:([a-z0-9-]+)\.html|index\.html)?$/.exec(path);
			if (!page) return "not a page of the website";
			const document = page[1] ?? "README";
			return isPage(document) && document in site.docs ? wrong(`docs/${document}.md`, hash) : `no page ${path}`;
		};

		const broken: string[] = [];
		const links = linksTo(WEBSITE);
		for (const { file, address } of links) {
			const why = whyNot(address.slice(WEBSITE.length));
			if (why) broken.push(`${file}: ${address} (${why})`);
		}
		for (const [, href] of home.matchAll(/\bhref="((?:docs\/|#)[^"]*)"/g)) {
			const why = whyNot(href);
			if (why) broken.push(`the home page: ${href} (${why})`);
		}
		expect(broken).toEqual([]);
		expect(links.length).toBeGreaterThan(2);
	});

	it("by name in comments and text name a document there is", () => {
		const broken = addresses(/(?<![\w/.-])docs\/[\w-]+\.md\b/g).filter(({ address }) => !kind(address));
		expect(broken).toEqual([]);
	});
});
