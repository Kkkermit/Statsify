import { act, render, screen, waitFor } from "@testing-library/react";
import { useState, type JSX } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useToasts } from "./notify";
import { couldNotOpen, useOnDemand } from "./onDemand";
import { once } from "../routes";

afterEach(() => useToasts.setState({ toasts: [] }));

const Panel = () => <p>Panel</p>;
type Code = { Panel: () => JSX.Element };

function Harness({ load, onFailed }: { load: () => Promise<Code>; onFailed: () => void }) {
	const [open, setOpen] = useState(false);
	const code = useOnDemand(load, open, () => {
		setOpen(false);
		onFailed();
	});
	return (
		<>
			<button onClick={() => setOpen((o) => !o)}>{open ? "Close" : "Open"}</button>
			{code ? <code.Panel /> : null}
		</>
	);
}

it("loads the code the first time it's wanted, and keeps it", async () => {
	const load = vi.fn(async () => ({ Panel }));
	render(<Harness load={load} onFailed={() => undefined} />);
	expect(load).not.toHaveBeenCalled();
	act(() => screen.getByRole("button", { name: "Open" }).click());
	expect(await screen.findByText("Panel")).toBeInTheDocument();
	act(() => screen.getByRole("button", { name: "Close" }).click());
	act(() => screen.getByRole("button", { name: "Open" }).click());
	expect(screen.getByText("Panel")).toBeInTheDocument();
	expect(load).toHaveBeenCalledOnce();
});

it("shows code that's already here at once, not a render later", async () => {
	const load = once(async () => ({ Panel }));
	await load();
	const renders: boolean[] = [];
	function Opened() {
		const code = useOnDemand(load, true, () => undefined);
		renders.push(code !== null);
		return null;
	}
	render(<Opened />);
	await act(() => load());
	expect(renders).not.toContain(false);
});

it("puts things back when the code can't be downloaded, and tries again next time", async () => {
	const onFailed = vi.fn();
	const load = once(
		vi
			.fn<() => Promise<Code>>()
			.mockRejectedValueOnce(new Error("Failed to fetch dynamically imported module"))
			.mockResolvedValue({ Panel }),
	);
	render(<Harness load={load} onFailed={onFailed} />);
	act(() => screen.getByRole("button", { name: "Open" }).click());
	await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
	expect(screen.getByRole("button", { name: "Open" })).toBeInTheDocument();
	act(() => screen.getByRole("button", { name: "Open" }).click());
	expect(await screen.findByText("Panel")).toBeInTheDocument();
});

it("says what couldn't open, with a way to try again", () => {
	const retry = vi.fn();
	couldNotOpen("the developer log", retry);
	const [shown] = useToasts.getState().toasts;
	expect(shown).toMatchObject({
		title: "Couldn't open the developer log",
		tone: "error",
		action: { label: "Try again" },
	});
	shown.action?.run();
	expect(retry).toHaveBeenCalledOnce();
});
