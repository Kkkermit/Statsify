/** Asks again for what couldn't be loaded, once Spotify answers or the browser is back online. */

/** One kind of request may go on failing while the rest are answered. */
const GAP_MS = 60_000;

const loaders = new Set<() => void>();
let last = Number.NEGATIVE_INFINITY;
let timer = 0;

export function onAnsweredAgain(loader: () => void): () => void {
	loaders.add(loader);
	return () => void loaders.delete(loader);
}

const askAgain = () => loaders.forEach((loader) => loader());
if (typeof window !== "undefined") window.addEventListener("online", askAgain);

/** Spotify answers again, after refusing requests or being out of reach. */
export function answeredAgain(): void {
	if (timer) return;
	const wait = last + GAP_MS - performance.now();
	if (wait > 0) {
		timer = window.setTimeout(load, wait);
		return;
	}
	load();
}

function load(): void {
	timer = 0;
	last = performance.now();
	askAgain();
}
