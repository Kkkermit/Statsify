import { screen } from "@testing-library/react";
import { Profiler } from "react";
import { expect, it } from "vitest";
import { renderWithProviders } from "../testUtils";
import { CardItem, CardView } from "./CardView";

it.each(["grid", "list"] as const)("draws the first screens of a long %s at once and the rest in steps", (view) => {
	const steps: number[] = [];
	const count = () => screen.queryAllByRole("link").length;
	renderWithProviders(
		<Profiler id="cards" onRender={() => steps.push(count())}>
			<CardView options={{ view, size: "large" }}>
				{Array.from({ length: 400 }, (_, i) => (
					<CardItem key={i} to={`/playlist/${i}`} images={[]} title={`Playlist ${i}`} />
				))}
			</CardView>
		</Profiler>,
	);
	expect(steps[0]).toBe(60);
	expect(steps.every((n, i) => i === 0 || n - steps[i - 1] <= 100)).toBe(true);
	expect(count()).toBe(400);
	expect(screen.getAllByRole("link").at(-1)).toHaveTextContent("Playlist 399");
});
