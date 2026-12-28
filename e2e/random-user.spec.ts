import { expect, test, type Page } from "@playwright/test";
import { playerBar, seedStorage, sidewaysScroll, trackErrors } from "./helpers";

/**
 * Someone clicking, typing, dragging and going back without looking, in the demo. The seed decides every
 * step and the page's clock only moves between steps, so a failure's seed and steps show how to repeat it.
 */

const STEPS = 40;

/** One run each: where it starts, and the window it uses. */
const RUNS = [
	{ seed: 1, path: "/", width: 1366, height: 768 },
	{ seed: 2, path: "/library", width: 1366, height: 768 },
	{ seed: 3, path: "/insights", width: 1024, height: 768 },
	{ seed: 4, path: "/now-playing", width: 390, height: 844 },
];

/** They leave the demo or the app, or open the system's file picker. */
const LEAVES = /sign out|leave demo|use my spotify|open in spotify|erase|choose files|reload|developer tools/i;

const KEYS = [
	"Escape",
	"Enter",
	" ",
	"Tab",
	"Shift+Tab",
	"ArrowDown",
	"ArrowUp",
	"ArrowRight",
	"PageDown",
	"Home",
	"n",
	"p",
	"s",
	"r",
	"l",
	"f",
	"q",
	"/",
	"?",
	"[",
];
const WORDS = ["the", "é", "0", "<b>", "🎵", "a very long search that finds nothing at all"];

/** Mulberry32: the same numbers for the same seed. */
function numbers(seed: number) {
	let a = seed;
	const next = () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
	const below = (n: number) => Math.floor(next() * n);
	return { below, pick: <T>(list: readonly T[]) => list[below(list.length)] };
}

/** Every control on screen that a click would reach, in the page's order. */
const controls = (page: Page) =>
	page.evaluate(() => {
		const found: { x: number; y: number; name: string; types: boolean }[] = [];
		for (const el of document.querySelectorAll<HTMLElement>(
			"a[href], button, input, select, [role=slider], [data-drag-handle]",
		)) {
			const box = el.getBoundingClientRect();
			const x = Math.round(box.x + box.width / 2);
			const y = Math.round(box.y + box.height / 2);
			const hit = document.elementFromPoint(x, y);
			if (!hit || !(el.contains(hit) || hit.closest("label")?.contains(el))) continue;
			const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
			found.push({
				x,
				y,
				name: name || el.tagName.toLowerCase(),
				types: el.matches("input:not([type]), input[type=text], input[type=search]"),
			});
		}
		return found;
	});

/** What no page should ever show. */
const problems = async (page: Page): Promise<string[]> => {
	const seen = await page.evaluate(() => {
		const text = document.body.innerText;
		return [
			...(text.trim() ? [] : ["a blank page"]),
			...(document.querySelector('[role="alert"] h1')
				? [`an error screen: ${document.querySelector("h1")!.textContent}`]
				: []),
			...(/\bNaN\b|\bundefined\b|\[object |Invalid Date/.exec(text) ?? []).map((bad) => `“${bad}” on the page`),
		];
	});
	const sideways = await sidewaysScroll(page);
	return sideways > 1 ? [...seen, `the page scrolls ${sideways}px sideways`] : seen;
};

/**
 * Lets the same time pass at every step, however long the page really takes: it waits for what is on its way
 * with the clock stopped. A seed's next step then finds the same page each time.
 */
async function settle(page: Page, loading: Set<unknown>): Promise<void> {
	// Animations keep the real time. The endless ones (a spinner) aren't waited for.
	const moving = () =>
		page.evaluate(() =>
			document.getAnimations().some((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity),
		);
	for (let n = 0; n < 3; n++) {
		await page.clock.runFor(250);
		let before = "";
		for (let look = 0; look < 200; look++) {
			const now = JSON.stringify(await controls(page));
			if (now === before && !loading.size && !(await moving())) break;
			before = now;
		}
	}
}

for (const { seed, path, width, height } of RUNS) {
	test(`random clicks, keys and drags from ${path} at ${width} px break nothing (seed ${seed})`, async ({ page }) => {
		const { below, pick } = numbers(seed);
		const errors = trackErrors(page);
		const steps: string[] = [];
		const loading = new Set<unknown>();
		page.on("request", (request) => loading.add(request));
		page.on("requestfinished", (request) => loading.delete(request));
		page.on("requestfailed", (request) => loading.delete(request));
		await page.addInitScript(() => {
			// Links out of the app would open tabs, and Back on its first page would leave it.
			window.open = () => null;
			addEventListener(
				"click",
				(e) => (e.target as Element).closest?.('a[target="_blank"]') && e.preventDefault(),
				true,
			);
			const { navigation } = window as unknown as { navigation: { currentEntry: { index: number } } };
			const go = history.go.bind(history);
			history.go = (by = 0) => void (navigation.currentEntry.index + by > 0 && go(by));
			history.back = () => history.go(-1);
			// The demo shuffles.
			let n = 0;
			Math.random = () => (n = (n * 16807 + 11) % 2147483647) / 2147483647;
		});
		await page.setViewportSize({ width, height });
		await page.clock.install({ time: new Date(2025, 5, 12, 10) });
		await page.clock.pauseAt(new Date(2025, 5, 12, 11));
		await seedStorage(page, { "ss.demo": true, "ss.settings": { state: { motion: "reduced" }, version: 2 } });
		await page.goto(path);
		await settle(page, loading);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

		const act = async () => {
			const on = await controls(page);
			const safe = on.filter((c) => !LEAVES.test(c.name));
			const target = safe.length ? pick(safe) : { x: 5, y: 5, name: "the corner", types: false };
			const dice = below(100);
			if (dice < 60) {
				const times = pick([1, 1, 1, 1, 2, 3]);
				steps.push(`click ${times}x "${target.name}"`);
				await page.mouse.click(target.x, target.y, { clickCount: times });
				if (target.types) {
					const words = pick(WORDS);
					steps.push(`type "${words}"`);
					await page.keyboard.insertText(words);
				}
			} else if (dice < 78) {
				const keys = Array.from({ length: 1 + below(3) }, () => pick(KEYS));
				steps.push(`press ${keys.map((k) => (k === " " ? "Space" : k)).join(", ")}`);
				for (const key of keys) await page.keyboard.press(key);
			} else if (dice < 86) {
				const to = on.length ? pick(on) : target;
				steps.push(`drag "${target.name}" to "${to.name}"`);
				await page.mouse.move(target.x, target.y);
				await page.mouse.down();
				await page.mouse.move(to.x, to.y, { steps: 4 });
				await page.mouse.up();
			} else if (dice < 93) {
				const by = pick([-600, 300, 900]);
				steps.push(`scroll ${by}`);
				await page.mouse.move(width / 2, height / 2);
				await page.mouse.wheel(0, by);
			} else {
				steps.push("go back");
				await page.evaluate(() => history.back());
			}
		};
		const check = async () => expect([...errors, ...(await problems(page))]).toEqual([]);

		try {
			for (let n = 0; n < STEPS; n++) {
				await act();
				await settle(page, loading);
				await check();
			}
			steps.push("Esc until nothing is open");
			for (let n = 0; n < 5; n++) {
				await page.keyboard.press("Escape");
				await page.clock.runFor(300);
			}
			await settle(page, loading);
			await check();
			await page.clock.resume();
			await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
			await expect(page.locator("dialog[open], [role=menu]")).toHaveCount(0);
			await expect(playerBar(page).getByRole("button", { name: /^(Play|Pause)$/ })).toBeVisible();
		} catch (error) {
			const list = steps.map((step, n) => `  ${n + 1}. ${step}`).join("\n");
			throw new Error(
				`Seed ${seed}, from ${path} at ${width} × ${height}, now at ${page.url()}:\n${list}\n\n${(error as Error).message}`,
				{ cause: error },
			);
		}
	});
}
