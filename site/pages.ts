import type { Token, Tokens } from "marked";
import {
	describe,
	escapeHtml,
	headingsOf,
	parse,
	plainText,
	questionGroupsOf,
	questionsOf,
	render,
	sectionsOf,
	type Targets,
} from "./markdown.ts";

/**
 * The website's documentation pages: which there are, their menu and links, and the parts of the
 * home page that come from the same files. Pure: vite.config.ts reads the files and hands them over.
 */

export const REPOSITORY = "https://github.com/Kkkermit/Statsify";
export const WEBSITE = "https://kkkermit.github.io/Statsify/";
/** The document that lists the others, and whose order the menu and Previous and Next follow. */
export const INDEX = "README";

export interface Files {
	/** The Markdown of every file directly in docs/, by its name without `.md`. */
	docs: Record<string, string>;
	/** site/partials, by name without `.html`. */
	partials: Record<string, string>;
	/** What is at this path from the repository's root. */
	kind: (path: string) => "file" | "directory" | null;
	imageSize: (path: string) => { width: number; height: number };
}

export interface MenuGroup {
	title: string;
	pages: { name: string; title: string }[];
}

/** A section of a page the search on the home page looks through. */
export interface SearchEntry {
	/** What leads there from the home page. */
	href: string;
	title: string;
	/** The page it's on; the same as `title` for the page itself. */
	page: string;
	text: string;
}

/** User documents have lower-case names and are pages here; the upper-case ones are for contributors, on GitHub. */
export const isPage = (name: string) => name === INDEX || /^[a-z0-9-]+$/.test(name);

/** `faq` → `faq.html`; the index is the folder's own address. */
const pageFile = (name: string) => (name === INDEX ? "" : `${name}.html`);
export const pagePath = (name: string) => (name === INDEX ? "docs/index.html" : `docs/${name}.html`);

/**
 * The menu, from docs/README.md: each `##` is a group, and each entry of the list under it that
 * starts with a link to a page is that page. A page missing from it would have no way in, so that
 * stops the build.
 */
export function menuOf(docs: Files["docs"]): MenuGroup[] {
	const groups: MenuGroup[] = [];
	for (const token of parse(docs[INDEX])) {
		if (token.type === "heading" && token.depth === 2) groups.push({ title: plainText(token.tokens ?? []), pages: [] });
		if (token.type !== "list") continue;
		for (const item of (token as Tokens.List).items) {
			const link = (item.tokens[0] as Tokens.Text).tokens?.[0] as Tokens.Link | undefined;
			const name = link?.type === "link" ? /^([a-z0-9-]+)\.md$/.exec(link.href)?.[1] : undefined;
			if (name) groups.at(-1)?.pages.push({ name, title: plainText(link?.tokens ?? []) });
		}
	}
	const listed = groups.flatMap((g) => g.pages.map((p) => p.name));
	const missing = Object.keys(docs).filter((name) => isPage(name) && name !== INDEX && !listed.includes(name));
	if (missing.length) throw new Error(`docs/README.md doesn't list ${missing.map((m) => `${m}.md`).join(", ")}`);
	const unknown = listed.filter((name) => !(name in docs));
	if (unknown.length) throw new Error(`docs/README.md lists ${unknown.join(", ")}, which docs/ doesn't have`);
	return groups.filter((g) => g.pages.length > 0);
}

/**
 * Where the links and pictures of the document `name` lead, on a page whose way to the home page is
 * `home`: between documents, from page to page; to this website, within it; to any other file, to
 * GitHub. A link to nothing stops the build.
 */
export function targetsFor(name: string, files: Files, home: "" | "../"): Targets {
	const docs = home ? "" : "docs/";
	const pathOf = (href: string) => {
		const url = new URL(href, "file:///docs/");
		const path = decodeURIComponent(url.pathname).replace(/^\/|\/$/g, "");
		const kind = files.kind(path);
		if (!kind) throw new Error(`docs/${name}.md links to ${href}, which doesn't exist`);
		return { path, hash: url.hash, kind };
	};
	return {
		link(href) {
			if (href.startsWith("#")) return home ? href : `${docs}${pageFile(name)}${href}`;
			if (href.startsWith(WEBSITE)) return `${home}${href.slice(WEBSITE.length)}` || "./";
			if (/^(https?|mailto):/.test(href)) return href;
			const { path, hash, kind } = pathOf(href);
			const page = /^docs\/([^/]+)\.md$/.exec(path)?.[1];
			if (page && isPage(page)) return `${docs}${pageFile(page) || (home ? "./" : "")}${hash}`;
			return `${REPOSITORY}/${kind === "directory" ? "tree" : "blob"}/main/${path}${hash}`;
		},
		image(src) {
			const { path } = pathOf(src);
			// From the page's folder in site/ to the file; the build gives it an address of its own.
			return { src: `${home}../${path}`, ...files.imageSize(path) };
		},
	};
}

/** Fills in a template: `{{name}}` as text, `{{{name}}}` as HTML. */
export function fill(template: string, values: Record<string, string>): string {
	const value = (name: string) => {
		if (!(name in values)) throw new Error(`Nothing to fill in for {{${name}}}`);
		return values[name];
	};
	return template
		.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_, html?: string, text?: string) =>
			html ? value(html) : escapeHtml(value(text ?? "")),
		);
}

/** The parts every page shares: what goes in the head, the icons, the header and the footer. */
export function partials(files: Files, home: "" | "../"): Record<string, string> {
	const values = {
		home,
		docs: home ? "./" : "docs/",
		// "true": this part of the site, not this very page.
		docsCurrent: home ? ' aria-current="true"' : "",
	};
	return Object.fromEntries(
		["head", "icons", "header", "footer"].map((name) => [name, fill(files.partials[name], values)]),
	);
}

/** Width and height of a WebP picture, from its header, so pages can keep its place while it loads. */
export function webpSize(file: Uint8Array): { width: number; height: number } {
	const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
	const chunk = String.fromCharCode(...file.subarray(12, 16));
	if (chunk === "VP8X") {
		const at24 = (i: number) => view.getUint16(i, true) + (view.getUint8(i + 2) << 16) + 1;
		return { width: at24(24), height: at24(27) };
	}
	if (chunk === "VP8L") {
		const bits = view.getUint32(21, true);
		return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
	}
	if (chunk === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
	throw new Error("Not a WebP picture");
}

const titleOf = (tokens: Token[]) => headingsOf(tokens).find((h) => h.depth === 1)?.text ?? "";

function menuHtml(menu: MenuGroup[], current: string, tokens: Token[]): string {
	const entry = (name: string, title: string) => {
		const here = name === current;
		const sections = here ? headingsOf(tokens).filter((h) => h.depth === 2) : [];
		const inPage = sections.length
			? `<ul class="docs-sections">${sections.map((s) => `<li><a href="#${escapeHtml(s.id)}">${escapeHtml(s.text)}</a></li>`).join("")}</ul>`
			: "";
		return `<li><a href="${pageFile(name) || "./"}"${here ? ' aria-current="page"' : ""}>${escapeHtml(title)}</a>${inPage}</li>`;
	};
	const groups = menu.map(
		(g, i) =>
			`<p class="docs-group" id="menu-${i}">${escapeHtml(g.title)}</p><ul aria-labelledby="menu-${i}">${g.pages.map((p) => entry(p.name, p.title)).join("")}</ul>`,
	);
	// The index lists its own sections already, as the groups below it.
	const index = `<ul><li><a href="./"${current === INDEX ? ' aria-current="page"' : ""}>All the documentation</a></li></ul>`;
	return [index, ...groups].join("\n");
}

function pagerHtml(menu: MenuGroup[], current: string): string {
	const order = [{ name: INDEX, title: "All the documentation" }, ...menu.flatMap((g) => g.pages)];
	const at = order.findIndex((p) => p.name === current);
	const link = (page: { name: string; title: string } | undefined, rel: "prev" | "next", word: string) =>
		page
			? `<a class="pager-${rel}" rel="${rel}" href="${pageFile(page.name) || "./"}"><span>${word}</span> <strong>${escapeHtml(page.title)}</strong></a>`
			: "";
	return link(order[at - 1], "prev", "Previous") + link(order[at + 1], "next", "Next");
}

/** The whole HTML of a documentation page. */
export function docPage(name: string, files: Files): string {
	const tokens = parse(files.docs[name]);
	const title = titleOf(tokens);
	const menu = menuOf(files.docs);
	return fill(files.partials.doc, {
		...partials(files, "../"),
		title: name === INDEX ? title : `${title} · Statsify documentation`,
		description: describe(tokens),
		menu: menuHtml(menu, name, tokens),
		article: render(tokens, targetsFor(name, files, "../")),
		pager: pagerHtml(menu, name),
		source: `${REPOSITORY}/blob/main/docs/${name}.md`,
	});
}

const qaHtml = (questions: { title: string; html: string }[]) =>
	questions
		.map((q) => `<details class="qa"><summary>${q.title}</summary><div class="qa-body">${q.html}</div></details>`)
		.join("\n");

/** The home page's Troubleshooting and FAQ, from the same documents. */
export function homeHelp(files: Files): Record<"troubleshooting" | "topics" | "faq", string> {
	const troubleshooting = questionGroupsOf(
		parse(files.docs.troubleshooting),
		targetsFor("troubleshooting", files, ""),
	);
	const id = (group: { id: string }) => escapeHtml(`t-${group.id}`);
	return {
		troubleshooting: troubleshooting
			.map(
				(g) =>
					`<div class="qa-group" id="${id(g)}" data-qa-group><h3>${escapeHtml(g.title)}</h3>\n${qaHtml(g.questions)}</div>`,
			)
			.join("\n"),
		topics: `<ul>${troubleshooting.map((g) => `<li><a href="#${id(g)}">${escapeHtml(g.title)}</a></li>`).join("")}</ul>`,
		faq: qaHtml(questionsOf(parse(files.docs.faq), 2, targetsFor("faq", files, ""))),
	};
}

/** What the home page's search finds besides its own answers: every section of the other documents. */
export function searchEntries(files: Files): SearchEntry[] {
	const pages = [INDEX, ...menuOf(files.docs).flatMap((g) => g.pages.map((p) => p.name))];
	const shown = new Set(
		questionGroupsOf(parse(files.docs.troubleshooting), targetsFor("troubleshooting", files, "")).map((g) => g.title),
	);
	return pages.flatMap((name) => {
		if (name === "faq" || name === INDEX) return [];
		const tokens = parse(files.docs[name]);
		const page = titleOf(tokens);
		let group = "";
		return sectionsOf(tokens).flatMap((section) => {
			if (section.depth === 2) group = section.text;
			// The home page has these questions itself.
			if (name === "troubleshooting" && (section.depth === 1 || shown.has(group))) return [];
			const hash = section.depth === 1 ? "" : `#${section.id}`;
			return { href: `docs/${pageFile(name)}${hash}`, title: section.text, page, text: section.body };
		});
	});
}
