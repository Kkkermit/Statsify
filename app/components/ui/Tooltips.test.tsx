import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../../settings/store";
import { TooltipLayer } from "./Tooltips";

afterEach(() => useSettings.setState({ singleKeyShortcuts: true }));

describe("<TooltipLayer />", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	function hover(target: Element, pointerType = "mouse") {
		fireEvent.pointerOver(target, { pointerType });
		act(() => {
			vi.advanceTimersByTime(500);
		});
	}

	it("shows the tip, state and key chips after a short delay, out of the accessibility tree when it repeats the name", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Shuffle" aria-pressed="true" data-tip="Shuffle" data-tip-state="on" aria-keyshortcuts="S">
					x
				</button>
			</>,
		);
		const button = screen.getByRole("button", { name: "Shuffle" });
		fireEvent.pointerOver(button, { pointerType: "mouse" });
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
		act(() => {
			vi.advanceTimersByTime(500);
		});
		const tip = screen.getByRole("tooltip", { hidden: true });
		expect(tip).toHaveTextContent("Shuffle: onS");
		expect(tip.querySelector("kbd")).toHaveTextContent("S");
		expect(tip).toHaveAttribute("aria-hidden", "true");
		expect(button).not.toHaveAttribute("aria-describedby");
	});

	it("hides single-key chips while those shortcuts are off", () => {
		useSettings.setState({ singleKeyShortcuts: false });
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Lyrics" data-tip="Lyrics" aria-keyshortcuts="L">
					x
				</button>
			</>,
		);
		hover(screen.getByRole("button"));
		expect(screen.getByRole("tooltip", { hidden: true }).querySelector("kbd")).toBeNull();
	});

	it("a tip that adds to the name describes the element while it shows", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Show lyrics later" data-tip="Lyrics running ahead? Show them 0.1 s later">
					x
				</button>
			</>,
		);
		const button = screen.getByRole("button");
		hover(button);
		const tip = screen.getByRole("tooltip");
		expect(tip).not.toHaveAttribute("aria-hidden");
		expect(button).toHaveAccessibleDescription("Lyrics running ahead? Show them 0.1 s later");
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("tooltip")).toBeNull();
		expect(button).not.toHaveAttribute("aria-describedby");
	});

	it("stays away after Esc until the pointer leaves, even when it moves within the control", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Next" data-tip="Next">
					<svg data-testid="icon" />
				</button>
			</>,
		);
		const button = screen.getByRole("button");
		hover(button);
		fireEvent.keyDown(document, { key: "Escape" });
		hover(screen.getByTestId("icon"));
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
		fireEvent.pointerOut(button, { pointerType: "mouse", relatedTarget: document.body });
		hover(button);
		expect(screen.getByRole("tooltip", { hidden: true })).toBeInTheDocument();
	});

	it("never shows for touch, and a tap's focus doesn't bring it up", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Next" data-tip="Next">
					x
				</button>
			</>,
		);
		const button = screen.getByRole("button");
		hover(button, "touch");
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
		fireEvent.pointerDown(button, { pointerType: "touch" });
		// jsdom can't tell keyboard focus from any other, so this stands in for a browser that
		// counts focus after a tap as keyboard focus.
		vi.spyOn(button, "matches").mockReturnValue(true);
		act(() => button.focus());
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
	});
});
