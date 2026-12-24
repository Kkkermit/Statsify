import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLayout } from "../../settings/layout";
import { renderWithProviders } from "../testUtils";
import { useToasts } from "../../lib/notify";
import { sanitizeSections, setSections } from "../../settings/pageOptions";
import { CustomisableSections, type SectionDef } from "./CustomisableSections";
import { endCustomise, loadCustomise, startCustomise } from "./customiseStore";
import { leave, moveAmong } from "./editing";

const DEFAULTS = ["charts", "records", "habits", "podcasts"];
const section = (id: string, title: string): SectionDef => ({
	id,
	title,
	content: <section aria-label={title}>{title} content</section>,
});
const ON_PAGE = [section("charts", "Charts"), section("records", "Records"), section("habits", "Habits")];

const shown = () => screen.queryAllByRole("region").map((r) => r.getAttribute("aria-label"));

async function customise() {
	await act(async () => {
		startCustomise("insights", "/insights");
		await loadCustomise();
	});
	return screen.findByRole("list", { name: "Sections" });
}

beforeEach(() => useLayout.setState({ sections: undefined }));
afterEach(() => endCustomise());

describe("<CustomisableSections />", () => {
	it("shows the page's sections in the saved order, without those hidden, and new ones in their default place", () => {
		setSections("insights", { order: ["habits", "charts"], hidden: ["records", "gone"] });
		renderWithProviders(<CustomisableSections page="insights" sections={ON_PAGE} defaults={DEFAULTS} />, {
			route: "/insights",
		});
		expect(shown()).toEqual(["Habits", "Charts"]);
	});

	it("in customise mode, frames each section to move or hide, and keeps hidden ones in a tray to show again", async () => {
		const user = userEvent.setup();
		renderWithProviders(<CustomisableSections page="insights" sections={ON_PAGE} defaults={DEFAULTS} />, {
			route: "/insights",
		});
		const list = await customise();
		const names = () =>
			within(list)
				.getAllByRole("listitem")
				.map((li) => li.querySelector("span")?.textContent);
		expect(names()).toEqual(["Charts", "Records", "Habits"]);
		// The sections themselves are previews, out of reach.
		expect(screen.getByText("Charts content").closest("[inert]")).not.toBeNull();

		const options = screen.getByRole("button", { name: "Options for Charts" });
		expect(options).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
		await user.click(options);
		expect(screen.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
		expect(screen.getByRole("menuitem", { name: "Move to top" })).toBeDisabled();
		await user.click(screen.getByRole("menuitem", { name: "Move to bottom" }));
		expect(names()).toEqual(["Records", "Habits", "Charts"]);
		await waitFor(() => expect(screen.getByRole("button", { name: "Options for Charts" })).toHaveFocus());

		await user.click(screen.getByRole("button", { name: "Options for Records" }));
		await user.click(screen.getByRole("menuitem", { name: "Hide" }));
		expect(names()).toEqual(["Habits", "Charts"]);
		// Focus moves on to the section that took its place.
		await waitFor(() => expect(screen.getByRole("button", { name: "Options for Habits" })).toHaveFocus());
		const tray = screen.getByRole("region", { name: "Hidden sections" });
		await user.click(within(tray).getByRole("button", { name: "Show Records" }));
		expect(names()).toEqual(["Records", "Habits", "Charts"]);
		expect(screen.queryByRole("region", { name: "Hidden sections" })).not.toBeInTheDocument();

		// A section that isn't on the page now (Podcasts) keeps its place in the saved order.
		expect(useLayout.getState().sections).toEqual({
			insights: { order: ["records", "habits", "charts", "podcasts"], hidden: [] },
		});
	});

	it("puts the sections back as they were on Cancel", async () => {
		const user = userEvent.setup();
		renderWithProviders(<CustomisableSections page="insights" sections={ON_PAGE} defaults={DEFAULTS} />, {
			route: "/insights",
		});
		await customise();
		await user.click(screen.getByRole("button", { name: "Options for Habits" }));
		await user.click(screen.getByRole("menuitem", { name: "Hide" }));
		act(() => leave(true));
		expect(shown()).toEqual(["Charts", "Records", "Habits"]);
		expect(useLayout.getState().sections).toBeUndefined();
	});
});

describe("Reset to default", () => {
	it("pressed twice, still undoes to the layout there was", async () => {
		const user = userEvent.setup();
		renderWithProviders(<CustomisableSections page="insights" sections={ON_PAGE} defaults={DEFAULTS} />, {
			route: "/insights",
		});
		await customise();
		await user.click(screen.getByRole("button", { name: "Options for Habits" }));
		await user.click(screen.getByRole("menuitem", { name: "Hide" }));
		await user.dblClick(screen.getByRole("button", { name: "Reset to default" }));
		expect(sanitizeSections(useLayout.getState().sections).insights).toBeUndefined();
		const undos = useToasts.getState().toasts.filter((t) => t.action?.label === "Undo");
		expect(undos).toHaveLength(1);
		act(() => undos[0].action?.run());
		expect(sanitizeSections(useLayout.getState().sections).insights?.hidden).toEqual(["habits"]);
	});
});

describe("moveAmong", () => {
	it("moves a key among those shown, leaving the others where they are", () => {
		const full = ["a", "hidden", "b", "c", "away"];
		expect(moveAmong(full, ["a", "b", "c"], "a", 2)).toEqual(["hidden", "b", "c", "a", "away"]);
		expect(moveAmong(full, ["a", "b", "c"], "c", 0)).toEqual(["c", "a", "hidden", "b", "away"]);
		expect(moveAmong(full, ["a", "b", "c"], "b", 1)).toEqual(full);
	});
});
