import { act, render, screen } from "@testing-library/react";
import { Suspense, use } from "react";
import { BrowserRouter } from "react-router";
import { expect, it } from "vitest";
import { useAddressState } from "./addressState";

const any = () => true;

it("shows a choice at once, and keeps it, while the page it leads to is still being drawn", async () => {
	window.history.replaceState(null, "", "/insights?period=30d");
	let drawn = () => {};
	const drawing = new Promise<void>((resolve) => (drawn = resolve));
	const Figures = ({ period }: { period: string }) => {
		if (period !== "30d") use(drawing);
		return <p>Figures for {period}</p>;
	};
	const Page = () => {
		const [period, setPeriod, chosen] = useAddressState<string>("period", "all", any);
		const [, setView] = useAddressState<string>("view", "history", any);
		return (
			<>
				<button onClick={() => setPeriod("90d")}>{chosen}</button>
				<button onClick={() => setView("taste")}>Taste</button>
				<Suspense>
					<Figures period={period} />
				</Suspense>
			</>
		);
	};
	render(<Page />, { wrapper: BrowserRouter });
	const press = (name: string) => act(async () => screen.getByRole("button", { name }).click());
	await press("30d");
	expect(screen.getByRole("button", { name: "90d" })).toBeVisible();
	expect(screen.getByText("Figures for 30d")).toBeVisible();

	// Another choice in the meantime doesn't undo the first.
	await press("Taste");
	await act(async () => drawn());
	expect(screen.getByText("Figures for 90d")).toBeVisible();
	expect(window.location.search).toBe("?period=90d&view=taste");
});
