import { describe, expect, it } from "vitest";
import { docPage, fill, homeHelp, menuOf, searchEntries, targetsFor, webpSize, type Files } from "./pages";

const REPOSITORY = "https://github.com/Kkkermit/Statsify";

const docs = {
	README:
		"# Documentation\n\nEverything.\n\n## Start\n\n- [Install & run](install.md): how\n\n## Help\n\n- [Troubleshooting](troubleshooting.md)\n- [FAQ](faq.md)\n\n## For contributors\n\n- [Database](DATABASE.md)\n- [Security](../SECURITY.md)\n",
	install: "# Install & run\n\nGet it.\n\n## Windows\n\nOpen the installer.\n\n## Updating\n\nAgain.\n",
	troubleshooting:
		"# Troubleshooting\n\nFind it.\n\n## Signing in\n\n### No\n\nSee [updating](install.md#updating) or [below](#the-log).\n\n## The log\n\nIt shows more.\n",
	faq: "# FAQ\n\nShort.\n\n## Free?\n\nYes.\n",
	DATABASE: "# Database\n",
};

const files: Files = {
	docs,
	partials: {
		head: '<link href="{{home}}../public/favicon.svg" />',
		icons: "",
		header: '<a href="{{home}}#top">Statsify</a><a href="{{docs}}"{{{docsCurrent}}}>Docs</a>',
		footer: "",
		doc: '<title>{{title}}</title><meta content="{{description}}" />{{{head}}}{{{icons}}}{{{header}}}<menu>{{{menu}}}</menu><main>{{{article}}}</main><nav>{{{pager}}}</nav>{{{footer}}}{{source}}',
	},
	kind: (path) =>
		/^(SECURITY\.md|docs\/(\w+\.md|x\.webp))$/.test(path)
			? "file"
			: /^docs(\/screenshots)?$/.test(path)
				? "directory"
				: null,
	imageSize: () => ({ width: 2, height: 1 }),
};

describe("links in a document", () => {
	const page = targetsFor("install", files, "../").link;
	const home = targetsFor("install", files, "").link;

	it("go from page to page", () => {
		expect(page("faq.md")).toBe("faq.html");
		expect(page("faq.md#free")).toBe("faq.html#free");
		expect(page("#windows")).toBe("#windows");
		expect(page("README.md")).toBe("./");
		expect(home("faq.md#free")).toBe("docs/faq.html#free");
		expect(home("#windows")).toBe("docs/install.html#windows");
		expect(home("README.md")).toBe("docs/");
	});

	it("go to GitHub for anything that isn't a page", () => {
		expect(page("DATABASE.md#where")).toBe(`${REPOSITORY}/blob/main/docs/DATABASE.md#where`);
		expect(page("../SECURITY.md")).toBe(`${REPOSITORY}/blob/main/SECURITY.md`);
		expect(page("screenshots/")).toBe(`${REPOSITORY}/tree/main/docs/screenshots`);
	});

	it("stay within the website when they name it, and leave other addresses alone", () => {
		expect(page("https://kkkermit.github.io/Statsify/#download")).toBe("../#download");
		expect(home("https://kkkermit.github.io/Statsify/#download")).toBe("#download");
		expect(page("https://lrclib.net")).toBe("https://lrclib.net");
	});

	it("to nothing stop the build", () => {
		expect(() => page("gone.md.txt")).toThrow("docs/install.md links to gone.md.txt, which doesn't exist");
		expect(() => page("javascript:alert(1)")).toThrow(/doesn't exist/);
	});

	it("find pictures from the page's own folder", () => {
		expect(targetsFor("install", files, "../").image("x.webp")).toEqual({
			src: "../../docs/x.webp",
			width: 2,
			height: 1,
		});
	});
});

describe("the menu", () => {
	it("is the list in docs/README.md, without what isn't a page", () => {
		expect(menuOf(docs)).toEqual([
			{ title: "Start", pages: [{ name: "install", title: "Install & run" }] },
			{
				title: "Help",
				pages: [
					{ name: "troubleshooting", title: "Troubleshooting" },
					{ name: "faq", title: "FAQ" },
				],
			},
		]);
	});

	it("names a page that is missing from it, or that doesn't exist", () => {
		expect(() => menuOf({ ...docs, "new-page": "# New" })).toThrow("docs/README.md doesn't list new-page.md");
		const { faq: _faq, ...without } = docs;
		expect(() => menuOf(without)).toThrow("docs/README.md lists faq, which docs/ doesn't have");
	});
});

describe("a documentation page", () => {
	const page = docPage("troubleshooting", files);

	it("has its title, its description and its place on GitHub", () => {
		expect(page).toContain("<title>Troubleshooting · Statsify documentation</title>");
		expect(page).toContain('<meta content="Find it." />');
		expect(page).toContain(`${REPOSITORY}/blob/main/docs/troubleshooting.md`);
		expect(docPage("README", files)).toContain("<title>Documentation</title>");
	});

	it("marks itself in the menu, with its sections", () => {
		expect(page).toContain(
			'<li><a href="troubleshooting.html" aria-current="page">Troubleshooting</a><ul class="docs-sections"><li><a href="#signing-in">Signing in</a></li><li><a href="#the-log">The log</a></li></ul></li>',
		);
		expect(page).toContain('<li><a href="faq.html">FAQ</a></li>');
	});

	it("leads to the page before and the page after, and home", () => {
		expect(page).toMatch(/rel="prev" href="install\.html"><span>Previous<\/span> <strong>Install &amp; run<\/strong>/);
		expect(page).toMatch(/rel="next" href="faq\.html"><span>Next<\/span> <strong>FAQ<\/strong>/);
		expect(page).toContain('<a href="../#top">');
		expect(docPage("faq", files)).not.toContain('rel="next"');
		expect(docPage("README", files)).not.toContain('rel="prev"');
	});
});

describe("the home page's help", () => {
	it("is the questions of Troubleshooting and the FAQ", () => {
		const help = homeHelp(files);
		expect(help.troubleshooting).toContain('<div class="qa-group" id="t-signing-in" data-qa-group><h3>Signing in</h3>');
		expect(help.troubleshooting).toContain('href="docs/install.html#updating"');
		expect(help.troubleshooting).toContain('href="docs/troubleshooting.html#the-log"');
		expect(help.troubleshooting).not.toContain("It shows more.");
		expect(help.topics).toBe('<ul><li><a href="#t-signing-in">Signing in</a></li></ul>');
		expect(help.faq).toContain("<summary>Free?</summary>");
	});

	it("searches the sections it doesn't show itself", () => {
		expect(searchEntries(files)).toEqual([
			{ href: "docs/install.html", title: "Install & run", page: "Install & run", text: "Get it." },
			{ href: "docs/install.html#windows", title: "Windows", page: "Install & run", text: "Open the installer." },
			{ href: "docs/install.html#updating", title: "Updating", page: "Install & run", text: "Again." },
			{ href: "docs/troubleshooting.html#the-log", title: "The log", page: "Troubleshooting", text: "It shows more." },
		]);
	});
});

describe("templates", () => {
	it("escape text, take HTML as it is, and miss nothing", () => {
		expect(fill("{{a}}{{{b}}}", { a: "<i>$&", b: "<b>$1" })).toBe("&lt;i&gt;$&amp;<b>$1");
		expect(() => fill("{{c}}", {})).toThrow("Nothing to fill in for {{c}}");
		// A value that looks like a placeholder is only text.
		expect(fill("{{a}}{{b}}", { a: "{{b}}", b: "x" })).toBe("{{b}}x");
	});
});

describe("a WebP picture's size", () => {
	const file = (chunk: string, bytes: Record<number, number>) => {
		const data = new Uint8Array(32);
		data.set(
			[...chunk].map((c) => c.charCodeAt(0)),
			12,
		);
		for (const [at, byte] of Object.entries(bytes)) data[Number(at)] = byte;
		return data;
	};
	it("is read from each kind of file", () => {
		expect(webpSize(file("VP8 ", { 26: 0x70, 27: 0x08, 28: 0x46, 29: 0x05 }))).toEqual({ width: 2160, height: 1350 });
		expect(webpSize(file("VP8X", { 24: 0x6f, 25: 0x08, 27: 0x45, 28: 0x05 }))).toEqual({ width: 2160, height: 1350 });
		// 14 bits of width less one, then 14 of height less one.
		expect(webpSize(file("VP8L", { 21: 0x6f, 22: 0x48, 23: 0x51, 24: 0x01 }))).toEqual({ width: 2160, height: 1350 });
		expect(() => webpSize(file("JFIF", {}))).toThrow("Not a WebP picture");
	});
});
