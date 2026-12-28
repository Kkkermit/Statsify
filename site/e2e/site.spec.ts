import { readdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const MAC =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/** The user documents, each of which is a page: the lower-case files in docs/, and the list of them. */
const DOCS = [
	"docs/",
	...readdirSync("docs")
		.filter((f) => /^[a-z0-9-]+\.md$/.test(f))
		.map((f) => `docs/${f.replace(/md$/, "html")}`),
];

/** Opens a page and collects its errors (the build's releases come from e2e/releases.json). */
async function open(page: Page, path = "/"): Promise<string[]> {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	await page.goto(path);
	return errors;
}

async function noSeriousA11y(page: Page, label: string): Promise<void> {
	const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
	const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
	expect(serious.map((v) => `${label}: ${v.id} ${v.nodes[0]?.target.join(" ")} – ${v.help}`)).toEqual([]);
}

async function noSidewaysScroll(page: Page): Promise<void> {
	expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
		0,
	);
}

test.describe("the page", () => {
	for (const scheme of ["dark", "light"] as const) {
		test(`is accessible in ${scheme} mode, with every answer open [all sizes]`, async ({ page }) => {
			await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
			const errors = await open(page);
			await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your Spotify, by the numbers.");
			await expect(page.locator(".release").first()).toBeVisible();
			await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
			await noSeriousA11y(page, scheme);
			await noSidewaysScroll(page);
			expect(errors).toEqual([]);
		});
	}

	test("never scrolls sideways, from a small phone to a 4K screen", async ({ page }) => {
		await open(page);
		for (const width of [320, 375, 768, 1024, 1440, 2560, 3840]) {
			await page.setViewportSize({ width, height: 900 });
			await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
			await noSidewaysScroll(page);
		}
	});

	test("keeps still with reduced motion", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await open(page);
		await expect(page.locator(".hero-text > *").first()).toHaveCSS("animation-name", "none");
		await expect(page.locator(".hero-shot")).toHaveCSS("opacity", "1");
	});
});

test.describe("downloads", () => {
	test("offer the Windows installer to a Windows computer", async ({ page }) => {
		await open(page);
		const hero = page.getByRole("link", { name: "Download for Windows" });
		await expect(hero).toHaveAttribute("href", /\/v1\.2\.0\/Statsify_1\.2\.0_x64-setup\.exe$/);
		await expect(page.getByText("Version 1.2.0 for Windows 10 and 11", { exact: true })).toBeVisible();
		const windows = page.getByRole("region", { name: "Windows" });
		await expect(windows.getByText("Your system")).toBeVisible();
		const files = windows.getByRole("link", { name: /^Download/ });
		await expect(files).toHaveCount(3);
		await expect(files.nth(0)).toHaveAccessibleName("Download Installer for Windows (.exe)");
		await expect(files.nth(0)).toHaveClass(/button-primary/);
		await expect(files.nth(1)).toHaveAccessibleName(/^Download MSI package/);
		await expect(files.nth(2)).toHaveAccessibleName(/^Download Portable/);
		await expect(page.getByRole("region", { name: "macOS" }).getByText("Your system")).toBeHidden();
		await expect(page.getByRole("region", { name: "macOS" }).getByRole("link", { name: /^Download/ })).not.toHaveClass(
			/button-primary/,
		);
	});

	test.describe("on a Mac", () => {
		test.use({ userAgent: MAC });
		test("offer the disk image", async ({ page }) => {
			await open(page);
			await expect(page.getByRole("link", { name: "Download for macOS" })).toHaveAttribute("href", /_universal\.dmg$/);
			await expect(page.getByRole("region", { name: "macOS" }).getByText("Your system")).toBeVisible();
			await expect(page.getByRole("tab", { name: "macOS" })).toHaveAttribute("aria-selected", "true");
		});
	});

	test.describe("on Linux", () => {
		test.use({ userAgent: LINUX });
		test("let you choose between the package and the AppImage", async ({ page }) => {
			await open(page);
			const hero = page.getByRole("link", { name: "Download for Linux" });
			await expect(hero).toHaveAttribute("href", "#download");
			await expect(page.getByText("Version 1.2.0, as a Debian package or an AppImage", { exact: true })).toBeVisible();
			const files = page.getByRole("region", { name: "Linux" }).getByRole("link", { name: /^Download/ });
			await expect(files.nth(0)).toHaveAccessibleName(/^Download Debian package/);
			await expect(files.nth(1)).toHaveAccessibleName(/^Download AppImage/);
		});
	});

	test("say on a phone that Statsify is for computers [all sizes]", async ({ page, isMobile }) => {
		test.skip(!isMobile, "Only a phone is told this.");
		await open(page);
		await expect(page.getByText("Statsify runs on computers")).toBeVisible();
		await expect(page.getByRole("link", { name: "Download Statsify" }).first()).toHaveAttribute("href", "#download");
	});

	test("skip pre-releases, and link the checksums", async ({ page }) => {
		await open(page);
		await expect(page.getByText("Version 1.2.0, released 3 December 2026.")).toBeVisible();
		await page.getByText("Check a download against its checksum").click();
		await expect(page.getByRole("link", { name: "SHA256SUMS.txt" })).toHaveAttribute(
			"href",
			/\/v1\.2\.0\/SHA256SUMS\.txt$/,
		);
	});

	test("ask for a star on GitHub", async ({ page }) => {
		await open(page);
		await expect(page.getByRole("link", { name: "Star Statsify on GitHub" })).toHaveAttribute(
			"href",
			"https://github.com/Kkkermit/Statsify",
		);
		await expect(page.getByRole("banner").getByRole("link", { name: "Star on GitHub" })).toBeVisible();
		await expect(page.locator("[data-support]").getByRole("link", { name: "Buy me a coffee" })).toHaveAttribute(
			"href",
			"https://buymeacoffee.com/Kkermit",
		);
	});

	test("offer a coffee from the corner while reading, out of the way of the first screen and the support box", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await open(page);
		const corner = page.locator("[data-coffee]");
		await expect(corner).toBeHidden();
		await page.evaluate(() => document.getElementById("features")?.scrollIntoView());
		await expect(corner).toBeVisible();
		await expect(corner).toHaveAccessibleName("Buy me a coffee");
		await page.locator("[data-support]").scrollIntoViewIfNeeded();
		await expect(corner).toBeHidden();
	});
});

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false });
	test("every section reads, and downloads lead to GitHub Releases", async ({ page }) => {
		await page.goto("/");
		const windows = page.getByRole("region", { name: "Windows" });
		await expect(windows.getByRole("link", { name: "Open Releases" })).toHaveAttribute(
			"href",
			"https://github.com/Kkkermit/Statsify/releases/latest",
		);
		await expect(page.getByText("The release notes are on")).toBeVisible();
		for (const panel of ["Windows protected your PC", "Privacy & Security", "sudo apt install"]) {
			await expect(page.locator(".tab-panel", { hasText: panel })).toBeVisible();
		}
	});
});

test.describe("what's new", () => {
	test("lists the releases newest first, with the latest open", async ({ page }) => {
		await open(page);
		const releases = page.locator(".release");
		await expect(releases).toHaveCount(3);
		await expect(releases.nth(0).getByRole("heading", { level: 3 })).toHaveText("1.3.0-beta.1");
		await expect(releases.nth(0)).toContainText("Pre-release");
		await expect(releases.nth(0)).toHaveAttribute("open", "");
		await expect(releases.nth(1)).toContainText("Latest");
		await releases.nth(1).locator("summary").click();
		const latest = releases.nth(1);
		await expect(latest.getByRole("heading", { level: 4 })).toHaveText(["New features", "Bug fixes"]);
		await expect(latest.getByRole("listitem").first()).toHaveText("Lyrics that follow the song word by word #21");
		await expect(latest.getByRole("link", { name: "Pull request 21" })).toHaveAttribute(
			"href",
			"https://github.com/Kkkermit/Statsify/pull/21",
		);
		await expect(latest.locator("code")).toHaveText("All time");
		await expect(latest.getByRole("link", { name: "Every commit" })).toHaveAttribute(
			"href",
			/compare\/v1\.1\.0\.\.\.v1\.2\.0$/,
		);
		await releases.nth(2).locator("summary").click();
		await expect(releases.nth(2)).toContainText("The first release");
		await expect(releases.nth(2).getByRole("link", { name: "Every commit" })).toHaveCount(0);
	});

	test("shows change titles as text, never as markup", async ({ page }) => {
		await open(page);
		const latest = page.locator(".release").nth(1);
		await latest.locator("summary").click();
		await expect(latest.getByRole("listitem").last()).toContainText('<img src=x onerror="window.pwned=1"> in a title');
		await expect(latest.locator("img")).toHaveCount(0);
		expect(await page.evaluate(() => "pwned" in window)).toBe(false);
	});
});

test.describe("getting started", () => {
	test("tabs follow the arrow keys, Home and End", async ({ page }) => {
		await open(page);
		const windows = page.getByRole("tab", { name: "Windows" });
		await expect(windows).toHaveAttribute("aria-selected", "true");
		await expect(page.getByRole("tabpanel")).toContainText("Windows protected your PC");
		await windows.focus();
		await page.keyboard.press("ArrowRight");
		await expect(page.getByRole("tab", { name: "macOS" })).toBeFocused();
		await expect(page.getByRole("tabpanel")).toContainText("Privacy & Security");
		await page.keyboard.press("End");
		await expect(page.getByRole("tab", { name: "Linux" })).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("ArrowRight");
		await expect(windows).toBeFocused();
		await page.keyboard.press("ArrowLeft");
		await expect(page.getByRole("tabpanel")).toContainText("sudo apt install");
	});

	test("copies the redirect URI", async ({ page, context }) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await open(page);
		const step = page.locator("#connect-spotify");
		await step.getByRole("button", { name: "Copy address" }).click();
		await expect(step.getByRole("button", { name: "Copied" })).toHaveText("Copied");
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("http://127.0.0.1:43821/callback");
		await expect(page.locator("[data-announcer]")).toHaveText("Copied");
	});
});

test.describe("help", () => {
	test("search finds answers in help and the FAQ, and says when nothing matches", async ({ page }) => {
		await open(page);
		const search = page.getByRole("searchbox", { name: "Search the help and documentation" });
		await search.fill("redirect uri");
		await expect(page.locator("[data-search-status]")).toHaveText(/^\d+ answers?, \d+ sections? in the documentation$/);
		const visible = page.locator(".qa:visible");
		await expect(visible.first()).toContainText(/redirect/i);
		await expect(page.locator("#t-playing-music")).toBeHidden();
		await search.fill("premium");
		await expect(page.locator("#faq .qa:visible").first()).toContainText("Premium");
		await search.fill("zzzz nothing");
		await expect(page.getByText("Nothing matches that.")).toBeVisible();
		await expect(page.locator("[data-search-status]")).toHaveText("0 answers");
		await search.fill("");
		await expect(page.locator("#t-playing-music")).toBeVisible();
		await expect(page.getByText("Nothing matches that.")).toBeHidden();
	});

	test("opens a handful of matches by itself, and closes them again", async ({ page }) => {
		await open(page);
		const search = page.getByRole("searchbox", { name: "Search the help and documentation" });
		await search.fill("damaged");
		const answer = page.locator(".qa", { hasText: "is damaged and can't be opened" });
		await expect(answer).toHaveAttribute("open", "");
		await search.fill("");
		await expect(answer).not.toHaveAttribute("open", "");
		// As a phone types it, or as copied from the message.
		await search.fill("“is damaged and can’t be opened”?");
		await expect(answer).toHaveAttribute("open", "");
	});

	test("choosing a topic ends a search that hides it", async ({ page }) => {
		await open(page);
		const search = page.getByRole("searchbox", { name: "Search the help and documentation" });
		await search.fill("redirect uri");
		const lyrics = page.getByRole("heading", { name: "Lyrics", exact: true, level: 3 });
		await expect(lyrics).toBeHidden();
		await page
			.getByRole("navigation", { name: "Troubleshooting topics" })
			.getByRole("link", { name: "Lyrics" })
			.click();
		await expect(lyrics).toBeInViewport();
		await expect(search).toHaveValue("");
	});

	test("search finds sections of the documentation, the ones named after it first", async ({ page }) => {
		const errors = await open(page);
		const search = page.getByRole("searchbox", { name: "Search the help and documentation" });
		const found = page.locator("[data-search-pages]");
		await expect(found).toBeHidden();
		await search.fill("window material");
		await expect(page.locator("[data-search-status]")).toHaveText(/\d+ sections? in the documentation$/);
		await expect(found.getByRole("heading", { name: "In the documentation" })).toBeVisible();
		await expect(page.getByText("Nothing matches that.")).toBeHidden();
		const first = found.getByRole("listitem").first();
		await expect(first).toHaveText("Window material Make it yours");
		await first.getByRole("link").click();
		await expect(page).toHaveURL(/\/docs\/customising\.html#window-material$/);
		await expect(page.getByRole("heading", { name: "Window material" })).toBeInViewport();
		expect(errors).toEqual([]);
	});
});

test.describe("navigation", () => {
	test("the menu opens on a phone, closes on a link, and Esc gives focus back [all sizes]", async ({
		page,
		isMobile,
	}) => {
		test.skip(!isMobile, "The menu button is for narrow screens.");
		await open(page);
		const button = page.getByRole("button", { name: "Menu" });
		const nav = page.getByRole("navigation", { name: "Sections" });
		await expect(nav.getByRole("link", { name: "FAQ" })).toBeHidden();
		await button.click();
		await expect(button).toHaveAttribute("aria-expanded", "true");
		await nav.getByRole("link", { name: "Set up" }).click();
		await expect(button).toHaveAttribute("aria-expanded", "false");
		await expect(page).toHaveURL(/#set-up$/);
		await button.click();
		await page.keyboard.press("Escape");
		await expect(button).toHaveAttribute("aria-expanded", "false");
		await expect(button).toBeFocused();
	});

	test("marks the section you're reading", async ({ page }) => {
		await open(page);
		const nav = page.getByRole("navigation", { name: "Sections" });
		await nav.getByRole("link", { name: "Troubleshooting" }).click();
		await expect(nav.getByRole("link", { name: "Troubleshooting" })).toHaveAttribute("aria-current", "location");
	});

	test("skip link moves to the content", async ({ page }) => {
		await open(page);
		await page.keyboard.press("Tab");
		const skip = page.getByRole("link", { name: "Skip to content" });
		await expect(skip).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.locator("main")).toBeFocused();
	});
});

test.describe("the documentation", () => {
	for (const scheme of ["dark", "light"] as const) {
		test(`renders every page, accessible in ${scheme} mode [all sizes]`, async ({ page }) => {
			test.slow();
			await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
			for (const path of DOCS) {
				const errors = await open(page, path);
				await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
				await expect(page).toHaveTitle(/Statsify documentation$/);
				await expect(page.locator('.docs-menu a[aria-current="page"]')).toHaveCount(1);
				await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
				await noSeriousA11y(page, `${path} ${scheme}`);
				await noSidewaysScroll(page);
				expect(errors, path).toEqual([]);
			}
		});
	}

	test("never scrolls sideways, from a small phone to a large screen", async ({ page }) => {
		test.slow();
		for (const path of DOCS) {
			await page.goto(path);
			for (const width of [320, 768, 1024, 1366, 2560]) {
				await page.setViewportSize({ width, height: 900 });
				await noSidewaysScroll(page);
			}
		}
	});

	test("every link between pages leads to a page, and to a heading on it", async ({ page, request, baseURL }) => {
		const links = new Set<string>();
		for (const path of ["/", ...DOCS]) {
			await page.goto(path);
			const found = await page.locator("a[href]").evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
			for (const href of found) if (new URL(href).origin === baseURL) links.add(href);
		}
		expect(links.size).toBeGreaterThan(DOCS.length);
		const pages = new Map<string, string>();
		const broken: string[] = [];
		for (const href of links) {
			const { pathname, hash } = new URL(href);
			if (!pages.has(pathname)) {
				const response = await request.get(pathname);
				// The preview answers a page it doesn't have with the home page.
				const html = response.ok() ? await response.text() : "";
				pages.set(pathname, pathname === "/" || html.includes('class="wrap docs"') ? html : "");
			}
			const html = pages.get(pathname) ?? "";
			if (!html || (hash && !html.includes(`id="${decodeURIComponent(hash.slice(1))}"`))) broken.push(href);
		}
		expect(broken).toEqual([]);
	});

	test("the menu stays beside the page, marks it and lists its sections", async ({ page }) => {
		await open(page, "docs/install.html");
		const menu = page.getByRole("navigation", { name: "Documentation" });
		await expect(page.getByText("All pages")).toBeHidden();
		await expect(menu.getByRole("link", { name: "Install Statsify" })).toHaveAttribute("aria-current", "page");
		await menu.getByRole("link", { name: "Updating" }).click();
		await expect(page).toHaveURL(/#updating$/);
		await expect(page.getByRole("heading", { name: "Updating" })).toBeInViewport();
		await expect(menu.getByRole("link", { name: "Install Statsify" })).toBeInViewport();
		await menu.getByRole("link", { name: "Your library" }).click();
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your library");
	});

	test("the menu opens above the page on a phone, and closes on a section [all sizes]", async ({ page, isMobile }) => {
		test.skip(!isMobile, "Wide screens have the menu beside the page.");
		await open(page, "docs/faq.html");
		const menu = page.getByRole("navigation", { name: "Documentation" });
		await expect(menu).toBeHidden();
		await page.getByText("All pages").click();
		await menu.getByRole("link", { name: "Is there a phone app?" }).click();
		await expect(menu).toBeHidden();
		await expect(page.getByRole("heading", { name: "Is there a phone app?" })).toBeInViewport();
		await page.getByText("All pages").click();
		await menu.getByRole("link", { name: "Privacy" }).click();
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy");
	});

	test("a heading links to itself", async ({ page }) => {
		await open(page, "docs/privacy.html");
		await page.getByRole("heading", { name: "Permissions" }).getByRole("link").click();
		await expect(page).toHaveURL(/privacy\.html#permissions$/);
	});

	test("Next goes through every page in the menu's order, and Previous back", async ({ page }) => {
		await open(page, "docs/");
		const pager = page.getByRole("navigation", { name: "Previous and next" });
		const menu = await page.locator(".docs-menu nav a:not(.docs-sections a)").allTextContents();
		expect(menu).toHaveLength(DOCS.length);
		await expect(pager.getByRole("link", { name: /^Previous/ })).toHaveCount(0);
		for (const title of menu.slice(1)) {
			await pager.getByRole("link", { name: `Next ${title}`, exact: true }).click();
			await expect(page.locator('.docs-menu a[aria-current="page"]')).toHaveText(title);
		}
		await expect(pager.getByRole("link", { name: /^Next/ })).toHaveCount(0);
		await pager.getByRole("link", { name: `Previous ${menu.at(-2)}`, exact: true }).click();
		await expect(page.locator('.docs-menu a[aria-current="page"]')).toHaveText(menu.at(-2) ?? "");
	});

	test("copies a command, and shows the pictures", async ({ page, context }) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await open(page, "docs/spotify-setup.html");
		await page.getByRole("button", { name: "Copy address" }).click();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("http://127.0.0.1:43821/callback");
		await page.goto("docs/features.html");
		const picture = page.getByRole("img", { name: /^Statsify's Overview/ });
		await picture.scrollIntoViewIfNeeded();
		await expect.poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(2160);
	});

	test.describe("without JavaScript", () => {
		test.use({ javaScriptEnabled: false });
		test("has its menu, beside the page or behind All pages [all sizes]", async ({ page, isMobile }) => {
			await page.goto("docs/troubleshooting.html");
			const link = page.getByRole("navigation", { name: "Documentation" }).getByRole("link", { name: "FAQ" });
			if (isMobile) await page.getByText("All pages").click();
			await link.click();
			await expect(page.getByRole("heading", { level: 1 })).toHaveText("FAQ");
			await expect(page.getByRole("heading", { name: "Is Statsify free?" })).toBeVisible();
			await expect(page.getByRole("button", { name: "Copy" })).toHaveCount(0);
		});
	});
});
