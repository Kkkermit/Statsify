import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import { Link, MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAnnouncer } from "../../lib/notify";
import { useRouteFocus } from "./useRouteFocus";

function Shell() {
	const ref = useRef<HTMLElement>(null);
	useRouteFocus(ref);
	return (
		<div data-shell>
			<nav>
				<Link to="/plain">Plain page</Link>
				<Link to="/search">Search page</Link>
				<Link to="/customising">Customise a page</Link>
				<input aria-label="Search everything" />
				<input type="range" aria-label="Volume" />
				<div role="menu">
					<button role="menuitem">Unpin</button>
				</div>
			</nav>
			<main ref={ref}>
				<Routes>
					<Route path="/" element={<h1>Home</h1>} />
					<Route path="/plain" element={<Heading text="Plain" />} />
					<Route path="/search" element={<SearchLike />} />
					<Route path="/customising" element={<CustomisingLike />} />
					<Route path="/list" element={<List />} />
				</Routes>
			</main>
		</div>
	);
}

/** Its song comes `rowsAfter` ms after the page. */
let rowsAfter = 0;
function List() {
	const [here, setHere] = useState(!rowsAfter);
	useEffect(() => {
		const id = window.setTimeout(() => setHere(true), rowsAfter);
		return () => window.clearTimeout(id);
	}, []);
	return (
		<>
			<Heading text="List" />
			{here ? <Link to="/plain">A song</Link> : null}
		</>
	);
}

function Heading({ text }: { text: string }) {
	return (
		<h1 tabIndex={-1} data-page-heading>
			{text}
		</h1>
	);
}

/** Focuses its own field as it opens, as the Search page does. */
function SearchLike() {
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => input.current?.focus(), []);
	return (
		<>
			<Heading text="Search" />
			<input ref={input} aria-label="Query" />
		</>
	);
}

/** Its customise bar focuses its own heading as it appears. */
function CustomisingLike() {
	const bar = useRef<HTMLHeadingElement>(null);
	useEffect(() => bar.current?.focus(), []);
	return (
		<>
			<Heading text="Overview" />
			<section data-customise-bar>
				<h2 ref={bar} tabIndex={-1}>
					Customising Overview
				</h2>
			</section>
		</>
	);
}

function History() {
	const navigate = useNavigate();
	return (
		<>
			<button onClick={() => void navigate(-1)}>Back</button>
			<button onClick={() => void navigate(1)}>Forward</button>
			<button onClick={() => void navigate("?tab=2", { replace: true })}>Tab</button>
		</>
	);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("where a page is scrolled to", () => {
	/** jsdom lays nothing out: `<main>` as a scroller 500 px high. */
	function scroller(height: number) {
		const main = screen.getByRole("main");
		const size = { height };
		Object.defineProperty(main, "scrollHeight", { configurable: true, get: () => size.height });
		Object.defineProperty(main, "clientHeight", { configurable: true, value: 500 });
		main.scrollTo = ((to: ScrollToOptions) => {
			main.scrollTop = Math.max(0, Math.min(to.top ?? 0, size.height - 500));
			fireEvent.scroll(main);
		}) as typeof main.scrollTo;
		return { main, size, scroll: (top: number) => main.scrollTo({ top }) };
	}
	const click = (name: string) => fireEvent.click(screen.queryByRole("button", { name }) ?? screen.getByRole("link", { name }));
	const shell = () =>
		render(
			<MemoryRouter>
				<Shell />
				<History />
			</MemoryRouter>,
		);

	it("a link opens a page at its top; Back and Forward return to where each was left", () => {
		shell();
		const { main, scroll } = scroller(5000);
		scroll(3000);
		click("Plain page");
		expect(main.scrollTop).toBe(0);
		scroll(700);
		// A page's own changes to its address leave it where it is.
		click("Tab");
		expect(main.scrollTop).toBe(700);
		click("Back");
		expect(main.scrollTop).toBe(3000);
		click("Forward");
		expect(main.scrollTop).toBe(700);
	});

	it("waits for a page still loading to be long enough, unless the reader has started to scroll it", () => {
		shell();
		const { main, size, scroll } = scroller(5000);
		scroll(3000);
		click("Plain page");
		size.height = 800;
		click("Back");
		expect(main.scrollTop).toBe(0);
		// The page puts its search in its address as it opens (as Search does): the wait goes on.
		click("Tab");
		size.height = 5000;
		act(() => vi.advanceTimersByTime(100));
		expect(main.scrollTop).toBe(3000);

		click("Forward");
		size.height = 800;
		click("Back");
		fireEvent.wheel(main);
		scroll(200);
		size.height = 5000;
		act(() => vi.advanceTimersByTime(100));
		expect(main.scrollTop).toBe(200);
	});
});

describe("Back and Forward", () => {
	const at = (path: string) =>
		render(
			<MemoryRouter initialEntries={[path]}>
				<Shell />
				<History />
			</MemoryRouter>,
		);
	const press = (role: "link" | "button", name: string) => {
		const control = screen.getByRole(role, { name });
		act(() => control.focus());
		fireEvent.click(control);
		act(() => vi.advanceTimersByTime(200));
	};
	beforeEach(() => {
		rowsAfter = 0;
	});

	it("give focus back to what each page was left by, and announce the page", () => {
		at("/list");
		press("link", "A song");
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
		document.title = "List · Statsify";
		press("button", "Back");
		expect(screen.getByRole("link", { name: "A song" })).toHaveFocus();
		expect(useAnnouncer.getState().message).toBe("List");
		// Nothing on that page was used.
		press("button", "Forward");
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
	});

	it("go to the heading when the page was left from the sidebar, or what it was left by has gone", () => {
		at("/list");
		act(() => screen.getByRole("link", { name: "A song" }).focus());
		press("link", "Plain page");
		press("button", "Back");
		expect(screen.getByRole("heading", { name: "List" })).toHaveFocus();
		press("link", "A song");
		rowsAfter = 60_000;
		press("button", "Back");
		act(() => vi.advanceTimersByTime(10_000));
		expect(screen.getByRole("heading", { name: "List" })).toHaveFocus();
	});

	it("wait on the heading for what they return to, unless the reader has moved on", () => {
		const later = () => {
			// The song is drawn as the first of these ends.
			act(() => vi.advanceTimersByTime(1000));
			act(() => vi.advanceTimersByTime(200));
		};
		at("/list");
		rowsAfter = 1000;
		press("link", "A song");
		press("button", "Back");
		expect(screen.getByRole("heading", { name: "List" })).toHaveFocus();
		later();
		expect(screen.getByRole("link", { name: "A song" })).toHaveFocus();

		press("link", "A song");
		press("button", "Back");
		const search = screen.getByRole("textbox", { name: "Search everything" });
		act(() => search.focus());
		later();
		expect(search).toHaveFocus();
	});
});

describe("useRouteFocus", () => {
	it("moves focus to the new page's heading after navigating", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
	});

	it("does so for a link to the page it's on, but not as the page changes its own address", () => {
		render(
			<MemoryRouter initialEntries={["/plain"]}>
				<Shell />
				<Link to="/plain?day=2">Another day</Link>
				<History />
			</MemoryRouter>,
		);
		const press = (role: "link" | "button", name: string) => {
			const control = screen.getByRole(role, { name });
			control.focus();
			fireEvent.click(control);
			act(() => vi.advanceTimersByTime(200));
			return control;
		};
		press("link", "Another day");
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
		expect(press("button", "Tab")).toHaveFocus();
	});

	it("leaves focus in a text field the page focused itself", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Search page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("textbox", { name: "Query" })).toHaveFocus();
	});

	it("leaves focus in the top bar's search when it was opened while the page loaded", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		// "/" pressed before the page settled: typing goes there.
		screen.getByRole("textbox", { name: "Search everything" }).focus();
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("textbox", { name: "Search everything" })).toHaveFocus();
	});

	it("still moves focus to the heading from a slider outside the page", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		screen.getByRole("slider", { name: "Volume" }).focus();
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
	});

	it("leaves focus in an open menu, which wouldn't hear Esc without it", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		screen.getByRole("menuitem", { name: "Unpin" }).focus();
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("menuitem", { name: "Unpin" })).toHaveFocus();
	});

	it("leaves focus on the customise bar of a page opened in customise mode", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Customise a page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("heading", { name: "Customising Overview" })).toHaveFocus();
	});

	it("announces the page only when focus doesn't move to its heading, so it's never said twice", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		document.title = "Plain · Statsify";
		act(() => useAnnouncer.setState({ message: "" }));
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
		expect(useAnnouncer.getState().message).toBe("");

		document.title = "Search · Statsify";
		fireEvent.click(screen.getByRole("link", { name: "Search page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(useAnnouncer.getState().message).toBe("Search");
	});
});
