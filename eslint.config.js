import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

/**
 * Browser functions and values with names a module would give its own. TypeScript takes a call to a
 * local one that has since been removed for these: `stop()` would stop the page's downloads.
 */
const BROWSER_NAMES = ["blur", "close", "closed", "event", "external", "find", "focus", "length", "name", "open", "origin", "parent", "print", "scroll", "status", "stop", "top"];

export default tseslint.config(
	// .claude/worktrees: copies of the repo that coding agents work in.
	{ ignores: ["dist", "site/dist", "site/dist-test", "coverage", "src-tauri/target", "src-tauri/gen", "playwright-report", "test-results", ".claude"] },
	{
		extends: [js.configs.recommended, ...tseslint.configs.recommended],
		files: ["**/*.{ts,tsx}"],
		languageOptions: {
			ecmaVersion: 2023,
			globals: { ...globals.browser },
		},
		plugins: {
			"react-hooks": reactHooks,
			"react-refresh": reactRefresh,
		},
		rules: {
			...reactHooks.configs.recommended.rules,
			"react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
			"@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
			"@typescript-eslint/consistent-type-imports": "error",
			"no-restricted-globals": ["error", ...BROWSER_NAMES.map((name) => ({ name, message: `Write window.${name} if you mean the browser's.` }))],
		},
	},
	{
		files: ["e2e/**/*.ts", "*.config.ts", "site/e2e/**/*.ts", "site/*.config.ts"],
		languageOptions: { globals: { ...globals.node } },
	},
);
