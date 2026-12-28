import { Marked, type RendererObject, type Token, type Tokens } from "marked";

/**
 * Turns the documents in docs/ into HTML while the website builds. They are this repository's own
 * files; even so, everything in them is escaped, and the only markup they can use is <kbd>.
 */

/** Where a document's links and pictures lead on the page that shows it. */
export interface Targets {
	link: (href: string) => string;
	image: (src: string) => { src: string; width: number; height: number };
}

export interface Heading {
	depth: number;
	id: string;
	text: string;
}

/** A heading, and what the text under it says, up to the next heading. */
export interface Section extends Heading {
	body: string;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Gives headings the ids GitHub gives them, so one link works on both. A name used twice gets "-1", "-2"... */
export function createSlugger(): (text: string) => string {
	const used = new Map<string, number>();
	return (text) => {
		const slug = text
			.trim()
			.toLowerCase()
			.replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
			.replace(/ /g, "-");
		const count = used.get(slug) ?? 0;
		used.set(slug, count + 1);
		return count ? `${slug}-${count}` : slug;
	};
}

/** What tokens say, without their formatting. */
export function plainText(tokens: Token[]): string {
	return tokens
		.map((token): string => {
			switch (token.type) {
				case "html":
					return "";
				case "br":
				case "space":
					return " ";
				case "image":
					return "";
				case "list":
					return (token as Tokens.List).items.map((item) => plainText(item.tokens)).join(" ");
				case "table": {
					const { header, rows } = token as Tokens.Table;
					return [header, ...rows].map((row) => row.map((cell) => plainText(cell.tokens)).join(" ")).join(" ");
				}
				default: {
					const { tokens: inner, text } = token as { tokens?: Token[]; text?: string };
					const said = inner ? plainText(inner) : (text ?? "");
					return token.type === "paragraph" || token.type === "code" ? ` ${said} ` : said;
				}
			}
		})
		.join("");
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const lexer = new Marked({ gfm: true });

export function parse(markdown: string): Token[] {
	return lexer.lexer(markdown);
}

export function headingsOf(tokens: Token[]): Heading[] {
	const slug = createSlugger();
	return tokens
		.filter((t): t is Tokens.Heading => t.type === "heading")
		.map((t) => {
			const text = oneLine(plainText(t.tokens));
			return { depth: t.depth, id: slug(text), text };
		});
}

export function sectionsOf(tokens: Token[]): Section[] {
	const headings = headingsOf(tokens);
	const sections: Section[] = [];
	for (const token of tokens) {
		if (token.type === "heading") sections.push({ ...headings[sections.length], body: "" });
		else if (sections.length) sections[sections.length - 1].body += ` ${plainText([token])}`;
	}
	return sections.map((s) => ({ ...s, body: oneLine(s.body) }));
}

/** The first paragraph, for search engines and link previews: whole sentences, 200 characters at most. */
export function describe(tokens: Token[]): string {
	const first = tokens.find((t) => t.type === "paragraph");
	const text = first ? oneLine(plainText([first])) : "";
	let end = 0;
	for (const stop of text.matchAll(/[.!?](?=\s|$)/g)) if (stop.index < 200) end = stop.index + 1;
	return end ? text.slice(0, end) : text;
}

function renderer(targets: Targets, headings: Heading[]): RendererObject {
	let next = 0;
	return {
		// Marked leaves the text inside <kbd> as it is, and entities anywhere.
		text(token) {
			return "tokens" in token && token.tokens ? this.parser.parseInline(token.tokens) : escapeHtml(token.text);
		},
		heading({ tokens, depth }) {
			if (tokens.some((t) => t.type === "link"))
				throw new Error("A heading can't hold a link: it is a link to itself.");
			const inner = this.parser.parseInline(tokens);
			const heading = headings[next++];
			if (depth === 1) return `<h1 id="${escapeHtml(heading.id)}">${inner}</h1>\n`;
			const id = escapeHtml(heading.id);
			return `<h${depth} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${depth}>\n`;
		},
		link({ href, tokens }) {
			return `<a href="${escapeHtml(targets.link(href))}">${this.parser.parseInline(tokens)}</a>`;
		},
		image({ href, text }) {
			const { src, width, height } = targets.image(href);
			return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}" width="${width}" height="${height}" loading="lazy" />`;
		},
		// A picture on its own is a figure, not a paragraph of text.
		paragraph({ tokens }) {
			const inner = this.parser.parseInline(tokens);
			if (tokens.length === 1 && tokens[0].type === "image") return `<figure class="screen">${inner}</figure>\n`;
			return `<p>${inner}</p>\n`;
		},
		// The box the home page uses, which gets a copy button.
		code({ text }) {
			return `<div class="code"><code>${escapeHtml(text)}</code></div>\n`;
		},
		html({ text }) {
			if (/^\s*<!--[\s\S]*-->\s*$/.test(text)) return "";
			return /^<\/?kbd>$/.test(text.trim()) ? text : escapeHtml(text);
		},
	};
}

function parser(tokens: Token[], targets: Targets) {
	const marked = new Marked({ gfm: true, renderer: renderer(targets, headingsOf(tokens)) });
	return new marked.Parser(marked.defaults);
}

/** HTML of tokens from `parse`. */
export const render = (tokens: Token[], targets: Targets): string => parser(tokens, targets).parse(tokens);

const renderInline = (tokens: Token[], targets: Targets): string => parser([], targets).parseInline(tokens);

export interface Question {
	title: string;
	html: string;
}

export interface QuestionGroup {
	title: string;
	id: string;
	questions: Question[];
}

/** A document's top-level parts: each heading of `depth` with the tokens under it. */
function split(tokens: Token[], depth: number): { heading: Tokens.Heading; tokens: Token[] }[] {
	const parts: { heading: Tokens.Heading; tokens: Token[] }[] = [];
	for (const token of tokens) {
		if (token.type === "heading" && (token as Tokens.Heading).depth === depth)
			parts.push({ heading: token as Tokens.Heading, tokens: [] });
		else parts.at(-1)?.tokens.push(token);
	}
	return parts;
}

/** A document's questions and their answers, for the home page: every heading of `depth` is one. */
export function questionsOf(tokens: Token[], depth: number, targets: Targets): Question[] {
	return split(tokens, depth).map((part) => ({
		title: renderInline(part.heading.tokens, targets),
		html: render(part.tokens, targets),
	}));
}

/**
 * Questions under the `##` headings that hold nothing else. A part with words of its own (what the
 * developer log is, say) isn't a list of questions, and stays on its page.
 */
export function questionGroupsOf(tokens: Token[], targets: Targets): QuestionGroup[] {
	return split(tokens, 2).flatMap((part) => {
		if (part.tokens.find((t) => t.type !== "space")?.type !== "heading") return [];
		const title = oneLine(plainText(part.heading.tokens));
		return [{ title, id: createSlugger()(title), questions: questionsOf(part.tokens, 3, targets) }];
	});
}
