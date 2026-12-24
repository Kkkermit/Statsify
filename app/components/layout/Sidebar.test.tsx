import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLayout } from "../../settings/layout";
import { defaultNav, setNavPrefs } from "../../settings/pageOptions";
import { useSettings } from "../../settings/store";
import { enterDemo, signOut } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { NAV } from "./nav";
import { Sidebar } from "./Sidebar";

beforeEach(() => {
	enterDemo();
	useLayout.setState({ nav: defaultNav() });
});
afterEach(() => signOut());

const links = () =>
	within(screen.getByRole("navigation", { name: "Main" }))
		.getAllByRole("link")
		.map((a) => a.getAttribute("href"));

describe("<Sidebar />", () => {
	it("lists the pages in their groups, in the default order", () => {
		renderWithProviders(<Sidebar />);
		expect(links()).toEqual(["/", ...NAV.map((n) => n.to)]);
	});

	it("follows the order chosen in Settings › Layout, and leaves hidden pages out (never Settings)", () => {
		setNavPrefs({
			order: [
				"/streams",
				"/",
				"/top",
				"/recent",
				"/insights",
				"/now-playing",
				"/search",
				"/library",
				"/releases",
				"/settings",
				"/import",
			],
			hidden: ["/recent", "/settings", "/search"],
		});
		renderWithProviders(<Sidebar />);
		// The logo first, then each group in turn: Stats, Music, App.
		expect(links()).toEqual([
			"/",
			"/streams",
			"/",
			"/top",
			"/insights",
			"/now-playing",
			"/library",
			"/releases",
			"/settings",
			"/import",
		]);
	});

	it("never leaves Settings out, whatever storage holds (it's where hidden pages come back)", () => {
		// As stored, by hand or by damage: Settings › Layout itself never hides it.
		useLayout.setState({ nav: { hidden: ["/settings", "/insights"], order: [5, null, "/settings"] } });
		renderWithProviders(<Sidebar />);
		expect(links()).toContain("/settings");
		expect(links()).not.toContain("/insights");
	});

	it("drops a group whose pages are all hidden", () => {
		setNavPrefs({ hidden: ["/library", "/releases", "/search", "/now-playing"] });
		renderWithProviders(<Sidebar />);
		const nav = screen.getByRole("navigation", { name: "Main" });
		expect(Array.from(nav.querySelectorAll("p.eyebrow")).map((p) => p.textContent)).toEqual(["Stats", "App"]);
	});

	it("puts a page's badge inside its link, so its words are part of the link's name", () => {
		const item = NAV.find((n) => n.to === "/top")!;
		item.badge = ({ compact }) => <span>{compact ? ", new" : ", 3 new"}</span>;
		try {
			const { unmount } = renderWithProviders(<Sidebar />);
			expect(screen.getByRole("link", { name: "Top charts, 3 new" })).toHaveAttribute("href", "/top");
			unmount();
			// Collapsed, the sidebar shows icons only: the compact badge.
			useSettings.setState({ sidebarCollapsed: true });
			renderWithProviders(<Sidebar />);
			expect(screen.getByRole("link", { name: "Top charts, new" })).toHaveAttribute("href", "/top");
		} finally {
			delete item.badge;
			useSettings.setState({ sidebarCollapsed: false });
		}
	});
});
