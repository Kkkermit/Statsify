import { createHash } from "node:crypto";
import { loadConfigFromFile, type Plugin } from "vite";
import { describe, expect, it } from "vitest";

const SCRIPT = '\n\tdocument.documentElement.dataset.theme = "light";\n';
const PAGE = `<html>\n<head>\n</head>\n<body><script>${SCRIPT}</script><script type="module" src="/main.ts"></script></body>\n</html>`;
const HASH = `'sha256-${createHash("sha256").update(SCRIPT).digest("base64")}'`;

describe.each([
	["the web app", "vite.config.ts", "statsify-web-csp"],
	["the website", "site/vite.config.ts", "statsify-site-csp"],
])("the policy of %s", (_, config, name) => {
	/** What the built page lets scripts come from, apart from other sites. */
	const scriptsOf = async (page: string) => {
		const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, config);
		const plugin = (loaded?.config.plugins?.flat() as Plugin[]).find((p) => p.name === name);
		const built = (plugin?.transformIndexHtml as (html: string) => string)(page);
		const sources = /script-src ([^;]*);/.exec(built)?.[1].split(" ") ?? [];
		return sources.filter((source) => !source.startsWith("https://"));
	};

	it("allows the page's inline script by its hash, and no other", async () => {
		expect(await scriptsOf(PAGE)).toEqual(["'self'", HASH]);
	});

	it("still allows it when Git checked the page out with Windows line endings", async () => {
		expect(await scriptsOf(PAGE.replaceAll("\n", "\r\n"))).toEqual(["'self'", HASH]);
	});
});
