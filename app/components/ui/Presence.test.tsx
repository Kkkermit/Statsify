import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Presence } from "./Presence";

const list = (names: string[]) => (
	<Presence items={names} keyOf={String}>
		{(name, leaving) => <p {...leaving}>{name}</p>}
	</Presence>
);
const drawn = () => screen.queryAllByText(/./).map((p) => `${p.textContent}${p.hasAttribute("inert") ? " (leaving)" : ""}`);

/** jsdom runs no transitions: stands in for one that lasts until `finish()`. */
function withTransitions() {
	const pending: (() => void)[] = [];
	Element.prototype.getAnimations = () => [{ finished: new Promise<void>((done) => pending.push(done)) } as unknown as Animation];
	return { finish: () => act(async () => pending.splice(0).forEach((done) => done())) };
}

afterEach(() => {
	Reflect.deleteProperty(Element.prototype, "getAnimations");
});

it("keeps what has gone where it was, inert, until it has animated out", async () => {
	const transitions = withTransitions();
	const { rerender } = render(list(["a", "b", "c"]));
	rerender(list(["a", "c", "d"]));
	expect(drawn()).toEqual(["a", "b (leaving)", "c", "d"]);
	await transitions.finish();
	expect(drawn()).toEqual(["a", "c", "d"]);
});

it("keeps what comes back while it is on its way out", async () => {
	const transitions = withTransitions();
	const { rerender } = render(list(["a"]));
	const element = screen.getByText("a");
	rerender(list([]));
	expect(drawn()).toEqual(["a (leaving)"]);
	rerender(list(["a"]));
	await transitions.finish();
	expect(drawn()).toEqual(["a"]);
	expect(screen.getByText("a")).toBe(element);
});

it("removes at once what has nothing to animate (reduced motion)", () => {
	const { rerender } = render(list(["a", "b"]));
	rerender(list(["b"]));
	expect(drawn()).toEqual(["b"]);
});
