import { act, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { useNavigate, type NavigateFunction } from "react-router";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useLayout } from "../../settings/layout";
import { defaultNav } from "../../settings/pageOptions";
import { enterDemo, signOut } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { MobileNav } from "./MobileNav";
import { Sidebar } from "./Sidebar";

const nav: { navigate?: NavigateFunction } = {};
function Navigator() {
	const navigate = useNavigate();
	useEffect(() => void (nav.navigate = navigate), [navigate]);
	return null;
}

beforeEach(() => {
	enterDemo();
	useLayout.setState({ nav: defaultNav() });
});
afterEach(() => signOut());

/** What the sidebar and the phone's tabs mark, with the `aria-current` each has. */
const marked = () =>
	screen.getAllByRole("navigation", { name: "Main" }).map((links) =>
		within(links)
			.getAllByRole("link")
			.filter((a) => a.hasAttribute("aria-current"))
			.map((a) => `${a.textContent} ${a.getAttribute("aria-current")}`),
	);
const go = async (to: string | number) => act(async () => void (await nav.navigate?.(to as string)));

// First in the file: which section was opened last is kept while the app is open.
it("marks the Library where the app opens on an album or artist", () => {
	renderWithProviders(<Sidebar />, { route: "/album/b1" });
	expect(marked()).toEqual([["Library true"]]);
});

it("keeps the section marked on the pages inside it, and finds it again with Back and Forward", async () => {
	renderWithProviders(
		<>
			<Navigator />
			<Sidebar />
			<MobileNav />
		</>,
	);
	expect(marked()).toEqual([["Overview page"], ["Overview page"]]);

	await go("/top/artists");
	expect(marked()).toEqual([["Top charts page"], ["Top page"]]);
	await go("/artist/a1");
	await go("/album/b1");
	expect(marked()).toEqual([["Top charts true"], ["Top true"]]);
	// A playlist is the Library's, wherever its link was.
	await go("/playlist/p1");
	expect(marked()).toEqual([["Library true"], ["Library true"]]);
	await go("/artist/a2");
	expect(marked()).toEqual([["Library true"], ["Library true"]]);
	await go(-2);
	expect(marked()).toEqual([["Top charts true"], ["Top true"]]);
	await go(2);
	expect(marked()).toEqual([["Library true"], ["Library true"]]);

	await go("/lyrics");
	expect(marked()[0]).toEqual(["Now playing true"]);
	await go("/no-such-page");
	expect(marked()).toEqual([[], []]);
	await go("/constructor");
	expect(marked()).toEqual([[], []]);
	await go("/album/b1");
	expect(marked()).toEqual([["Now playing true"], []]);
});
