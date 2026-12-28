import { describe, expect, it } from "vitest";
import {
	createSlugger,
	describe as describeDocument,
	headingsOf,
	parse,
	questionGroupsOf,
	questionsOf,
	render,
	sectionsOf,
	type Targets,
} from "./markdown";

const targets: Targets = {
	link: (href) => `to:${href}`,
	image: (src) => ({ src: `img:${src}`, width: 20, height: 10 }),
};
const html = (markdown: string) => render(parse(markdown), targets);

describe("heading ids", () => {
	it("are the ones GitHub gives", () => {
		const slug = createSlugger();
		expect(slug("Plays Statsify saves itself")).toBe("plays-statsify-saves-itself");
		expect(slug("Schema (version 3)")).toBe("schema-version-3");
		expect(slug('macOS says Statsify "is damaged and can\'t be opened"')).toBe(
			"macos-says-statsify-is-damaged-and-cant-be-opened",
		);
		expect(slug("Library & search — a_b")).toBe("library--search--a_b");
		expect(slug("Écoute")).toBe("écoute");
	});

	it("tell headings with the same name apart", () => {
		const ids = headingsOf(parse("# A\n\n## Windows\n\n## macOS\n\n## Windows\n\n### `Windows`")).map((h) => h.id);
		expect(ids).toEqual(["a", "windows", "macos", "windows-1", "windows-2"]);
	});
});

describe("render", () => {
	it("escapes whatever a document holds, except <kbd>", () => {
		expect(html("Press <kbd>Alt</kbd> & <b onclick=x>go</b>")).toBe(
			"<p>Press <kbd>Alt</kbd> &amp; &lt;b onclick=x&gt;go&lt;/b&gt;</p>\n",
		);
		expect(html("<script>alert(1)</script>")).not.toContain("<script");
		expect(html("<kbd onclick=x>K</kbd>")).not.toContain("<kbd onclick");
		// Marked leaves the inside of a <kbd> alone.
		expect(html('a <kbd>&lt;"&</kbd>')).toBe("<p>a <kbd>&amp;lt;&quot;&amp;</kbd></p>\n");
		expect(html("```html\n<img src=x>\n```")).toBe('<div class="code"><code>&lt;img src=x&gt;</code></div>\n');
		expect(html('![a "b" <c>](x.webp)')).toContain('alt="a &quot;b&quot; &lt;c&gt;"');
		expect(html('[x](<a"onmouseover=y>)')).not.toContain('"onmouseover');
	});

	it("leaves comments out", () => {
		expect(html("<!-- a note -->\n\nText")).toBe("<p>Text</p>\n");
	});

	it("makes a heading a link to itself, but for the title", () => {
		expect(html("# Title\n\n## The `x` part")).toBe(
			'<h1 id="title">Title</h1>\n<h2 id="the-x-part"><a class="anchor" href="#the-x-part">The <code>x</code> part</a></h2>\n',
		);
		expect(() => html("## See [this](a.md)")).toThrow(/heading can't hold a link/);
	});

	it("sends links and pictures where they lead on the page", () => {
		expect(html("[FAQ](faq.md#a)")).toBe('<p><a href="to:faq.md#a">FAQ</a></p>\n');
		expect(html("![A cover](x.webp)")).toBe(
			'<figure class="screen"><img src="img:x.webp" alt="A cover" width="20" height="10" loading="lazy" /></figure>\n',
		);
	});
});

describe("sections", () => {
	it("have what's under each heading, as text", () => {
		const sections = sectionsOf(
			parse(
				"# A\n\nFirst *bit*.\n\n## B\n\n- one <kbd>K</kbd>\n- [two](x.md)\n\n| h | i |\n| - | - |\n| c | d |\n\n### C\n\n```\ncode\n```",
			),
		);
		expect(sections.map((s) => [s.depth, s.text, s.body])).toEqual([
			[1, "A", "First bit."],
			[2, "B", "one K two h i c d"],
			[3, "C", "code"],
		]);
	});

	it("describe a document by its first sentences", () => {
		expect(describeDocument(parse("# A\n\nOne [link](x.md). Two.\n\nThree."))).toBe("One link. Two.");
		const long = `${"word ".repeat(30)}end. ${"more ".repeat(30)}end.`;
		expect(describeDocument(parse(long))).toBe(`${"word ".repeat(30)}end.`);
	});
});

describe("questions", () => {
	const document = `# Help

Intro.

## Signing in

### Spotify says "no"

Do *this*.

### Second

See [the log](#the-log).

## The log

It holds everything.

### Tools

Not a question.
`;

	it("are the headings of one depth, with what's under each", () => {
		expect(questionsOf(parse("# F\n\nx\n\n## Is `it` free?\n\nYes.\n\nReally.\n\n## B?\n\nNo."), 2, targets)).toEqual([
			{ title: "Is <code>it</code> free?", html: "<p>Yes.</p>\n<p>Really.</p>\n" },
			{ title: "B?", html: "<p>No.</p>\n" },
		]);
	});

	it("are grouped by the parts that hold nothing else", () => {
		expect(questionGroupsOf(parse(document), targets)).toEqual([
			{
				title: "Signing in",
				id: "signing-in",
				questions: [
					{ title: "Spotify says &quot;no&quot;", html: "<p>Do <em>this</em>.</p>\n" },
					{ title: "Second", html: '<p>See <a href="to:#the-log">the log</a>.</p>\n' },
				],
			},
		]);
	});
});
