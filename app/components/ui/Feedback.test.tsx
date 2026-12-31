import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { SpotifyError } from "../../spotify/client";
import { ErrorState } from "./Feedback";

const show = (error: unknown, pageHeading = true) =>
	render(<ErrorState pageHeading={pageHeading} error={error} onRetry={() => undefined} />, { wrapper: MemoryRouter });
const offers = () => [...screen.queryAllByRole("link"), ...screen.getAllByRole("button")].map((el) => el.textContent);

it("leads on from a page whose playlist, album or artist isn't there, a mistyped link's too", () => {
	for (const status of [404, 400]) {
		const { unmount } = show(new SpotifyError("Not found", status, "not_found"));
		expect(offers()).toEqual(["Go to your library", "Search", "Technical details"]);
		expect(screen.getByRole("link", { name: "Go to your library" })).toHaveAttribute("href", "/library");
		unmount();
	}
});

it("offers to try again what may work the next time, or is only a part of a page", () => {
	const { unmount } = show(new SpotifyError("Server error", 500, "server"));
	expect(offers()).toEqual(["Try again", "Technical details"]);
	unmount();
	show(new SpotifyError("Not found", 404, "not_found"), false);
	expect(offers()).toEqual(["Try again", "Technical details"]);
});
