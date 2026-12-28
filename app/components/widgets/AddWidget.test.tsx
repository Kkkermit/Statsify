import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultOverview, MAX_WIDGETS, useLayout } from "../../settings/layout";
import { renderWithProviders, testWidget as widget } from "../testUtils";
import { AddWidget } from "./AddWidget";

beforeEach(() => useLayout.setState({ overview: defaultOverview() }));
afterEach(() => vi.restoreAllMocks());

describe("the widget gallery", () => {
	it("adds a widget at the end of the page, in its width, then says so and hands over its id", async () => {
		const user = userEvent.setup();
		const announce = vi.spyOn(await import("../../lib/notify"), "announce");
		const onAdded = vi.fn();
		renderWithProviders(<AddWidget onAdded={onAdded} />);
		await user.click(screen.getByRole("button", { name: "Add widget" }));
		const gallery = screen.getByRole("dialog", { name: "Add widget" });
		const item = within(gallery).getByRole("button", { name: "Top tracks" });
		expect(item).toHaveAccessibleDescription(/On your Overview: add another/);
		await user.click(item);
		const added = useLayout.getState().overview.at(-1);
		expect(added).toEqual({ id: "top-tracks-2", type: "top-tracks", width: "half", options: { range: "medium_term" } });
		expect(onAdded).toHaveBeenCalledWith("top-tracks-2");
		expect(announce).toHaveBeenCalledWith("Added Top tracks at the end of the page");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("says when the page is full rather than offering more", async () => {
		const user = userEvent.setup();
		act(() =>
			useLayout.setState({
				overview: Array.from({ length: MAX_WIDGETS }, (_, i) => widget("top-tracks", {}, `top-tracks-${i + 2}`)),
			}),
		);
		renderWithProviders(<AddWidget onAdded={() => undefined} />);
		await user.click(screen.getByRole("button", { name: "Add widget" }));
		expect(screen.getByText(/holds up to 16 widgets/)).toBeInTheDocument();
		expect(screen.queryByRole("list", { name: "Widgets you can add" })).toBeNull();
	});
});
