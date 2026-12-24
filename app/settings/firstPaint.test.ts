import { afterEach, describe, expect, it } from "vitest";
import html from "../../index.html?raw";

/**
 * index.html's inline script, which puts the saved theme and colours on <html> before the first
 * paint. It reads localStorage, which anything can have written to: only the exact variable names
 * it knows, and only plain colours, may reach the page.
 */
const opens = html.indexOf("<script>");
const script = opens < 0 ? "" : html.slice(opens + "<script>".length, html.indexOf("</script>", opens));

const style = () => document.documentElement.style;
const settings = (state: Record<string, unknown>) => JSON.stringify({ state, version: 2 });
const colours = (state: Record<string, unknown>) => JSON.stringify({ state, version: 1 });

function firstPaint(storage: Record<string, string>): CSSStyleDeclaration {
	localStorage.clear();
	for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
	document.documentElement.removeAttribute("style");
	new Function(script)();
	return style();
}

afterEach(() => {
	localStorage.clear();
	document.documentElement.removeAttribute("style");
	document.documentElement.dataset.theme = "midnight";
});

const TINTED = {
	"--accent": "#4dabf7",
	"--accent-text": "#4dabf7",
	"--accent-glow": "rgb(77 171 247 / 0.35)",
	"--chart-1": "#3f91d4",
	"--heat-5": "#4dabf7",
	"--bg": "#060709",
	"--surface-1": "#101317",
	"--surface-2": "#1a1d22",
	"--surface-3": "#24272d",
	"--border": "rgb(236 244 255 / 0.08)",
	"--border-strong": "rgb(236 244 255 / 0.16)",
};

describe("the first paint", () => {
	it("puts last session's accent and tint on the page while the theme matches and a tint is on", () => {
		const s = firstPaint({
			"ss.settings": settings({ theme: "midnight" }),
			"ss.colors": colours({ tint: "album" }),
			"ss.accentVars": JSON.stringify({ theme: "midnight", vars: TINTED, album: "#4dabf7" }),
		});
		for (const [name, value] of Object.entries(TINTED)) expect(s.getPropertyValue(name), name).toBe(value);
	});

	it("leaves the tint out when no tint is on, or on High contrast, and keeps the accent", () => {
		for (const [theme, colors] of [
			["midnight", colours({ tint: "off" })],
			["midnight", null],
			["midnight", "{not json"],
			["midnight", "null"],
			["contrast", colours({ tint: "choice" })],
		] as const) {
			const s = firstPaint({
				"ss.settings": settings({ theme }),
				...(colors === null ? {} : { "ss.colors": colors }),
				"ss.accentVars": JSON.stringify({ theme, vars: TINTED }),
			});
			const at = `${theme} with ${colors}`;
			expect(s.getPropertyValue("--accent"), at).toBe("#4dabf7");
			for (const name of ["--bg", "--surface-1", "--border"])
				expect(s.getPropertyValue(name), `${at}: ${name}`).toBe("");
		}
	});

	it("uses nothing saved for another theme", () => {
		const s = firstPaint({
			"ss.settings": settings({ theme: "light" }),
			"ss.colors": colours({ tint: "choice" }),
			"ss.accentVars": JSON.stringify({ theme: "midnight", vars: TINTED }),
		});
		expect(s.cssText).toBe("");
		expect(document.documentElement.dataset.theme).toBe("light");
	});

	it("never takes the see-through level, unknown names or anything but a plain colour from the cache", () => {
		const s = firstPaint({
			"ss.settings": settings({ theme: "midnight", transparency: true, transparencyLevel: 40 }),
			"ss.colors": colours({ tint: "choice" }),
			"ss.accentVars": JSON.stringify({
				theme: "midnight",
				vars: {
					"--bg-alpha": "0",
					"--surface-alpha": "0",
					"--accent": "url(https://evil.example/x)",
					"--accent-text": "#ff0000;}body{display:none",
					"--accent-ink": "red",
					"--accent-x": "#123456",
					"--chart-2": "#123456",
					"--heat-6": "#123456",
					"--surface-4": "#123456",
					"--bg2": "#123456",
					"--tip-fg": "#123456",
					// The tint never sets it (tint.ts): from the cache, nothing would take it away again.
					"--tip-key": "#123456",
					"--glass-blur": "#123456",
					"--accent-soft": ["#123456"],
					"--heat-1": "rgb(1 2 3) url(x)",
					"--heat-2": "var(--bg)",
					"--heat-3": "#ABCDEF",
					__proto__: "#123456",
					"--chart-1": "rgb(10 20 30 / 0.5)",
					"--surface-2": "#0a0b0c",
				},
			}),
		});
		// See-through comes from the settings alone (transparencyVars: 40 % → 0.6 and 0.78).
		expect(s.getPropertyValue("--bg-alpha")).toBe("0.6");
		expect(s.getPropertyValue("--surface-alpha")).toBe("0.78");
		// Only the two well-formed colours under known names got through.
		expect(s.getPropertyValue("--chart-1")).toBe("rgb(10 20 30 / 0.5)");
		expect(s.getPropertyValue("--surface-2")).toBe("#0a0b0c");
		expect(s.cssText).not.toMatch(/url|display|evil|#123456|var\(|#ABCDEF|red/i);
		expect(s.length).toBe(4);
	});

	it("survives a cache that isn't an object of colours", () => {
		for (const cache of [
			"[]",
			'"x"',
			"42",
			'{"theme":"midnight","vars":"--accent"}',
			'{"theme":"midnight","vars":null}',
			'{"theme":"midnight","vars":[1,2]}',
			"{broken",
		]) {
			const s = firstPaint({
				"ss.settings": settings({ theme: "midnight" }),
				"ss.colors": colours({ tint: "choice" }),
				"ss.accentVars": cache,
			});
			expect(s.cssText, cache).toBe("");
			expect(document.documentElement.dataset.theme).toBe("midnight");
		}
	});
});
