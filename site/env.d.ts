/// <reference types="vite/client" />

declare module "virtual:releases" {
	import type { Release } from "./releases";

	const releases: Release[];
	export default releases;
}

declare module "virtual:docs-search" {
	import type { SearchEntry } from "./pages";

	const entries: SearchEntry[];
	export default entries;
}
