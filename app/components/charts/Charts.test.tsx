import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AreaChart, BarList, ColumnChart, SplitBar, StatTile } from "./Charts";

const points = Array.from({ length: 12 }, (_, i) => ({ t: Date.UTC(2026, i, 1), v: i * 2 }));

afterEach(() => vi.unstubAllGlobals());

describe("<AreaChart />", () => {
	it("redraws at the new width when its container is resized", () => {
		const resized: (() => void)[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(cb: () => void) {
					resized.push(cb);
				}
				observe() {}
				disconnect() {}
			},
		);
		const { container } = render(<AreaChart points={points} label="Listening" formatX={String} formatValue={String} />);
		const chart = screen.getByRole("img", { name: /^Listening\./ });
		const gridRight = () => container.querySelector("svg line")?.getAttribute("x2");
		const before = gridRight();

		Object.defineProperty(chart, "clientWidth", { configurable: true, value: 800 });
		act(() => resized.forEach((cb) => cb()));
		// 800 px less 44 px of axis on the left and 12 px of padding on the right.
		expect(gridRight()).toBe("788");
		expect(gridRight()).not.toBe(before);
	});
});

describe("<ColumnChart />", () => {
	it("drops the tooltip instead of crashing when the hovered column goes away", () => {
		const columns = (n: number) => Array.from({ length: n }, (_, i) => ({ key: String(i), label: String(i), value: i + 1, tooltip: `Column ${i}` }));
		const { container, rerender } = render(<ColumnChart columns={columns(10)} label="Plays" formatValue={String} />);
		const bars = container.querySelectorAll(".group");
		fireEvent.pointerEnter(bars[9]);
		expect(screen.getByText("Column 9")).toBeInTheDocument();

		rerender(<ColumnChart columns={columns(3)} label="Plays" formatValue={String} />);
		expect(screen.queryByText(/^Column /)).toBeNull();
	});
});

describe("what a <ColumnChart /> says without pointing at it", () => {
	const columns = (n: number) => Array.from({ length: n }, (_, i) => ({ key: String(i), label: `Day ${i + 1}`, value: i === 4 ? 0 : i + 1, tooltip: `Day ${i + 1}` }));
	const texts = (chart: HTMLElement) => Array.from(chart.querySelectorAll("p, span"), (e) => e.textContent).filter((t) => t && !t.startsWith("Day"));
	/** jsdom lays nothing out: the chart measures this width. */
	const chartWidth = (px: number) => vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px);

	it("writes each value above its column when there are few", () => {
		chartWidth(600);
		render(<ColumnChart columns={columns(7)} label="Streams" formatValue={(v) => `${v} streams`} formatShort={String} />);
		expect(texts(screen.getByRole("img"))).toEqual(["1", "2", "3", "4", "6", "7"]);
	});

	it("says only the highest when there are many, or too little room", () => {
		chartWidth(600);
		const { unmount } = render(<ColumnChart columns={columns(13)} label="Streams" formatValue={(v) => `${v} streams`} formatShort={String} />);
		expect(texts(screen.getByRole("img"))).toEqual(["13 streams"]);
		unmount();
		chartWidth(300);
		render(<ColumnChart columns={columns(7)} label="Streams" formatValue={(v) => `${v} streams`} />);
		expect(texts(screen.getByRole("img"))).toEqual(["7 streams"]);
	});

	it("says which period isn't over, by name where its own label had no room", () => {
		chartWidth(600);
		const going = (n: number) => columns(n).map((c, i) => ({ ...c, value: 0, soFar: i === n - 1 }));
		const { rerender } = render(<ColumnChart columns={going(7)} label="Streams" formatValue={String} />);
		const chart = screen.getByRole("img");
		expect(texts(chart)).toEqual(["so far"]);
		fireEvent.keyDown(chart, { key: "End" });
		expect(screen.getByRole("status")).toHaveTextContent("Day 7 so far: 0");
		rerender(<ColumnChart columns={going(24)} label="Streams" formatValue={String} labelEvery={3} />);
		expect(chart).toHaveTextContent("Day 24 so far");
	});
});

describe("<ColumnChart /> by keyboard", () => {
	const columns = ["Mon", "Tue", "Wed"].map((d, i) => ({ key: d, label: d, value: [3, 9, 5][i], tooltip: `${d}day` }));

	it("reads out the column the arrow keys reach, from a live region outside the image", () => {
		render(<ColumnChart columns={columns} label="Plays by day" formatValue={(v) => `${v} plays`} />);
		const chart = screen.getByRole("img", { name: /^Plays by day\. .*arrow keys/ });
		chart.focus();
		fireEvent.keyDown(chart, { key: "ArrowRight" });
		// The first press lands on the highest column.
		const status = screen.getByRole("status");
		expect(status).toHaveTextContent("Tueday: 9 plays");
		fireEvent.keyDown(chart, { key: "ArrowRight" });
		expect(status).toHaveTextContent("Wedday: 5 plays");
		fireEvent.keyDown(chart, { key: "Home" });
		expect(status).toHaveTextContent("Monday: 3 plays");
		// Screen readers skip what's inside an image.
		expect(status.closest('[role="img"]')).toBeNull();
		fireEvent.blur(chart);
		expect(status).toHaveTextContent("");
	});
});

describe("<AreaChart /> by keyboard", () => {
	it("announces the point it moves to from outside the image", () => {
		render(
			<AreaChart
				points={points}
				label="Listening"
				formatX={(t) => `Month ${new Date(t).getUTCMonth() + 1}`}
				formatValue={(v) => `${v} h`}
			/>,
		);
		const chart = screen.getByRole("img", { name: /^Listening\./ });
		fireEvent.keyDown(chart, { key: "ArrowLeft" });
		const status = screen.getByRole("status");
		expect(status).toHaveTextContent("Month 11: 20 h");
		expect(status.closest('[role="img"]')).toBeNull();
	});

	it("counts a single point as one", () => {
		render(<AreaChart points={points.slice(1, 2)} label="Listening" formatX={() => "Feb"} formatValue={(v) => `${v} h`} />);
		expect(screen.getByRole("img", { name: /^Listening\. 1 point\. Peak 2 h in Feb\./ })).toBeInTheDocument();
	});

	it("goes to its first and last point with Home and End, without scrolling the page away", () => {
		render(<AreaChart points={points} label="Listening" formatX={(t) => `Month ${new Date(t).getUTCMonth() + 1}`} formatValue={(v) => `${v} h`} />);
		const chart = screen.getByRole("img", { name: /^Listening\./ });
		// fireEvent returns false when the key's own action was prevented.
		expect(fireEvent.keyDown(chart, { key: "Home" })).toBe(false);
		expect(screen.getByRole("status")).toHaveTextContent("Month 1: 0 h");
		expect(fireEvent.keyDown(chart, { key: "End" })).toBe(false);
		expect(screen.getByRole("status")).toHaveTextContent("Month 12: 22 h");
	});
});

describe("<BarList />", () => {
	const items = [
		{ key: "a", label: "Lo-fi", value: 0.1, display: "10%" },
		{ key: "b", label: "Jazz", value: 0.05, display: "5%" },
	];
	const widths = (container: HTMLElement) =>
		Array.from(container.querySelectorAll<HTMLElement>("[style]")).map((el) => el.style.width);
	const tracks = (container: HTMLElement) => container.querySelectorAll(".bg-surface-3").length;

	it("measures bars against the longest, even for shares under 1", () => {
		const { container } = render(<BarList label="Genres" items={items} />);
		expect(widths(container)).toEqual(["100%", "50%"]);
		// A track would say that the 10 % fills it.
		expect(tracks(container)).toBe(0);
	});

	it("measures shares of a whole against all of it, on a track that is all of it", () => {
		const { container } = render(<BarList label="Skips" items={items} max={1} />);
		expect(widths(container)).toEqual(["10%", "5%"]);
		expect(tracks(container)).toBe(2);
	});

	it("draws no bar for a row without a value to measure", () => {
		const { container } = render(<BarList label="Genres" items={[items[0], { key: "c", label: "Folk", display: "" }]} />);
		expect(widths(container)).toEqual(["100%"]);
		expect(screen.getByRole("list", { name: "Genres" })).toHaveTextContent("Folk");
	});

	it("gives a name the whole row when there's no figure beside it", () => {
		render(<BarList label="Artists" items={[{ key: "a", label: "The Example Band", display: "" }]} />);
		expect(screen.getByText("The Example Band").nextElementSibling).toBeNull();
	});

	it("leaves out the position numbers for a list that isn't a ranking", () => {
		render(<BarList label="Per year" items={items} ranked={false} />);
		expect(screen.getByRole("list", { name: "Per year" }).textContent).toBe("Lo-fi10%Jazz5%");
	});
});

describe("<ColumnChart /> labels", () => {
	it("labels fewer columns when narrow, each on one line", () => {
		const resized: (() => void)[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(cb: () => void) {
					resized.push(cb);
				}
				observe() {}
				disconnect() {}
			},
		);
		const days = ["Nov 25", "Nov 26", "Nov 27", "Nov 28", "Nov 29", "Nov 30", "Dec 1", "Dec 2"];
		const { container } = render(
			<ColumnChart
				columns={days.map((d, i) => ({ key: d, label: d, value: i + 1, tooltip: d }))}
				label="Streams"
				formatValue={String}
			/>,
		);
		const labels = () =>
			Array.from(container.querySelectorAll<HTMLElement>('[aria-hidden="true"] > span')).map((s) => s.textContent);
		const chart = screen.getByRole("img", { name: /^Streams\./ });

		Object.defineProperty(chart, "clientWidth", { configurable: true, value: 900 });
		act(() => resized.forEach((cb) => cb()));
		expect(labels()).toEqual(days);

		Object.defineProperty(chart, "clientWidth", { configurable: true, value: 260 });
		act(() => resized.forEach((cb) => cb()));
		expect(labels().length).toBeLessThan(days.length);
		expect(labels()[0]).toBe("Nov 25");
	});
});

describe("<SplitBar />", () => {
	it("gives parts percentages that add up to 100, the smallest ones too", () => {
		// 5 % is a sliver of the bar: its figure is beside its name.
		render(
			<SplitBar
				label="How plays ended"
				parts={[
					{ label: "Played to the end", value: 1_400, tone: "accent" },
					{ label: "Stopped partway", value: 100, tone: "half" },
					{ label: "Skipped", value: 500, tone: "muted" },
				]}
			/>,
		);
		expect(screen.getByRole("img", { name: "How plays ended: Played to the end 70%, Stopped partway 5%, Skipped 25%" })).toBeInTheDocument();
		expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Played to the end 70% 1,400", "Stopped partway 5% 100", "Skipped 25% 500"]);
	});
});

describe("<StatTile />", () => {
	it("shows a rise or fall with an arrow, says it in words, and a change that rounds to nothing without either", () => {
		const change = (words: string) => screen.getByText((_, el) => el?.tagName === "P" && el.textContent === `${words} vs the period before`);
		const { rerender } = render(<StatTile label="Streams" value="12" delta={{ value: 0.254, label: "vs the period before" }} />);
		expect(change("▲ up 25%")).toBeInTheDocument();
		expect(screen.getByText("▲")).toHaveAttribute("aria-hidden", "true");
		rerender(<StatTile label="Streams" value="12" delta={{ value: -0.004, label: "vs the period before" }} />);
		expect(change("0%")).toBeInTheDocument();
		expect(screen.queryByText(/[▲▼]/)).toBeNull();
		rerender(<StatTile label="Streams" value="12" delta={{ value: -0.5, label: "vs the period before" }} />);
		expect(change("▼ down 50%")).toBeInTheDocument();
		// Half a percent counts as a change.
		rerender(<StatTile label="Streams" value="12" delta={{ value: 0.005, label: "vs the period before" }} />);
		expect(change("▲ up 1%")).toBeInTheDocument();
		rerender(<StatTile label="Streams" value="12" delta={{ value: -0.005, label: "vs the period before" }} />);
		expect(change("▼ down 1%")).toBeInTheDocument();
	});
});
