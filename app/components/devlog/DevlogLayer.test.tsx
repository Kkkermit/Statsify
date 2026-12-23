import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import { expect, it } from "vitest";
import { devlog } from "../../lib/devlog";
import { DevlogLayer } from "./DevlogLayer";

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

// The panel's code loads inside the test, which can take a while on a busy machine.
it("opens with Ctrl + Shift + L, and stops following the log once closed", { timeout: 15_000 }, async () => {
	const user = userEvent.setup();
	let commits = 0;
	render(
		<Profiler id="devlog" onRender={() => commits++}>
			<DevlogLayer />
		</Profiler>,
	);
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	await user.keyboard("{Control>}{Shift>}L{/Shift}{/Control}");
	expect(await screen.findByRole("dialog", { name: "Developer log" })).toBeInTheDocument();
	await user.keyboard("{Control>}{Shift>}L{/Shift}{/Control}");
	await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

	// Every request the app makes is an entry: a closed panel mustn't sift the log for each one.
	const closedAt = commits;
	for (let i = 0; i < 5; i++) {
		devlog.event("test", `entry ${i}`);
		await nextFrame();
	}
	expect(commits).toBe(closedAt);
});
