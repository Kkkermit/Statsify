import { defineConfig, devices } from "@playwright/test";

// E2E_PORT lets several runs share a machine.
const port = Number(process.env.E2E_PORT) || 4173;
const origin = `http://127.0.0.1:${port}`;
const ci = Boolean(process.env.CI);

/**
 * What tablet and phone run: app.spec.ts and, from the other specs, the tests marked "[all sizes]".
 * Playwright matches these against "<project> <file> <describe titles> <title>".
 */
const ALL_SIZES = [/\[all sizes\]/, /(^| )app\.spec\.ts /];

export default defineConfig({
	testDir: "./e2e",
	timeout: 45_000,
	expect: { timeout: 10_000 },
	fullyParallel: true,
	forbidOnly: ci,
	retries: ci ? 1 : 0,
	// Half of a CI runner's cores: the album waves render in software, and the timing and pixel checks
	// need the rest.
	workers: ci ? 2 : undefined,
	reporter: ci ? [["github"], ["list"]] : "list",
	use: {
		baseURL: origin,
		screenshot: "only-on-failure",
	},
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } } },
		{
			name: "tablet",
			grep: ALL_SIZES,
			use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 }, hasTouch: true },
		},
		{ name: "phone", grep: ALL_SIZES, use: { ...devices["Pixel 7"] } },
	],
	webServer: {
		// E2E_PREBUILT: serve the dist/ that is there (CI builds once for all its jobs).
		command: `${process.env.E2E_PREBUILT ? "" : "npm run build && "}npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
		url: origin,
		reuseExistingServer: !ci,
		timeout: 180_000,
	},
});
