import { createEvent, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { domMin, LazyMotion, MotionConfig } from "framer-motion";
import { Link } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLayout } from "../../settings/layout";
import { defaultNav, setNavPrefs } from "../../settings/pageOptions";
import { enterDemo, signOut } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { MobileNav } from "./MobileNav";

beforeEach(() => {
	enterDemo();
	useLayout.setState({ nav: defaultNav() });
});
afterEach(() => signOut());

function renderNav() {
	return renderWithProviders(
		<LazyMotion features={domMin} strict>
			<MotionConfig reducedMotion="always">
				<MobileNav />
				<Link to="/insights">Elsewhere</Link>
			</MotionConfig>
		</LazyMotion>,
	);
}

describe("<MobileNav /> More sheet", () => {
	it("moves focus into the sheet, keeps Tab inside, and returns focus to More on Escape", async () => {
		const user = userEvent.setup();
		renderNav();
		const more = screen.getByRole("button", { name: "More" });
		await user.click(more);

		const sheet = screen.getByRole("dialog", { name: "More" });
		expect(more).toHaveAttribute("aria-expanded", "true");
		const close = screen.getByRole("button", { name: "Close" });
		expect(close).toHaveFocus();

		await user.tab({ shift: true });
		expect(sheet).toContainElement(document.activeElement as HTMLElement);
		await user.tab();
		expect(close).toHaveFocus();

		await user.keyboard("{Escape}");
		expect(more).toHaveFocus();
		expect(more).toHaveAttribute("aria-expanded", "false");
	});

	it("ignores the second press of a double tap on More, which finds the sheet under the finger", () => {
		renderNav();
		const more = screen.getByRole("button", { name: "More" });
		more.getBoundingClientRect = () => new DOMRect(300, 700, 80, 64);
		const press = (el: Element, at: number, clientY = 730) => {
			const click = createEvent.click(el, { detail: 1, clientX: 340, clientY });
			Object.defineProperty(click, "timeStamp", { value: at });
			fireEvent(el, click);
		};
		press(more, 1000);
		const sheet = screen.getByRole("dialog", { name: "More" });
		const account = within(sheet).getByRole("button", { name: "Use my Spotify account" });
		press(account, 1300);
		expect(more).toHaveAttribute("aria-expanded", "true");
		// Too late to be the same double tap, or somewhere else, it is meant.
		press(account, 1600);
		expect(more).toHaveAttribute("aria-expanded", "false");
		press(more, 2000);
		press(within(sheet).getByRole("button", { name: "Close" }), 2300, 300);
		expect(more).toHaveAttribute("aria-expanded", "false");
	});

	it("closes when the page changes some other way (Back, a shortcut)", async () => {
		const user = userEvent.setup();
		renderNav();
		await user.click(screen.getByRole("button", { name: "More" }));
		await user.click(screen.getByRole("link", { name: "Elsewhere" }));
		const more = screen.getByRole("button", { name: "More" });
		expect(more).toHaveAttribute("aria-expanded", "false");
		// For good: it doesn't open by itself once that page is shown again.
		await user.click(screen.getByRole("link", { name: "Overview" }));
		expect(more).toHaveAttribute("aria-expanded", "false");
	});
});

describe("<MobileNav /> tabs", () => {
	const tabs = () => Array.from(screen.getByRole("navigation", { name: "Main" }).querySelectorAll(":scope > ul > li")).map((li) => li.textContent);

	it("shows the four tabs chosen in Settings › Layout, in their order, beside More", async () => {
		setNavPrefs({ tabs: ["/streams", "/recent", "/", "/now-playing"] });
		renderNav();
		expect(tabs()).toEqual(["Streams", "Recent", "Overview", "Playing", "More"]);
	});

	it("keeps everything else under More, in the sidebar's order, without the hidden pages", async () => {
		const user = userEvent.setup();
		setNavPrefs({ order: ["/", "/top", "/insights", "/streams", "/recent", "/library", "/releases", "/search", "/now-playing", "/settings", "/import"], hidden: ["/recent"] });
		renderNav();
		await user.click(screen.getByRole("button", { name: "More" }));
		const sheet = screen.getByRole("dialog", { name: "More" });
		expect(
			Array.from(sheet.querySelectorAll("a"))
				.map((a) => a.getAttribute("href")),
		).toEqual(["/insights", "/streams", "/releases", "/now-playing", "/settings", "/import"]);
	});

	it("marks More as where you are only on a page it holds", async () => {
		setNavPrefs({ tabs: ["/top", "/search", "/library", "/settings"] });
		renderWithProviders(
			<LazyMotion features={domMin} strict>
				<MobileNav />
			</LazyMotion>,
			{ route: "/" },
		);
		// Overview is under More now: More shows as the current section there.
		expect(screen.getByRole("button", { name: "More" })).toHaveClass("text-fg");
	});
});
