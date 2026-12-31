import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// The default of 1 s is too short on a busy machine: the demo API takes up to 200 ms a request, and a
// page can make a few in a row.
configure({ asyncUtilTimeout: 5_000 });

afterEach(() => {
	cleanup();
	localStorage.clear();
	sessionStorage.clear();
});

// What jsdom lacks.
if (!window.matchMedia) {
	Object.defineProperty(window, "matchMedia", {
		writable: true,
		value: vi.fn().mockImplementation((query: string) => ({
			matches: false,
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(),
		})),
	});
}

class NoopObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
	takeRecords() {
		return [];
	}
}
/** Nothing is laid out here, so everything counts as in view. */
class InViewObserver extends NoopObserver {
	constructor(private readonly report: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
		super();
	}
	override observe(target?: Element) {
		if (target) queueMicrotask(() => this.report([{ target, isIntersecting: true }]));
	}
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IntersectionObserver ??= InViewObserver;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).ResizeObserver ??= NoopObserver;

window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.showModal) {
	HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
		this.open = false;
		this.dispatchEvent(new Event("close"));
	};
}

Element.prototype.scrollTo ??= function scrollTo() {};
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
