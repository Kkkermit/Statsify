import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { maskClientId } from "../../lib/env";
import Landing from "../../pages/Landing";
import Setup from "../../pages/Setup";
import { useSettings } from "../../settings/store";
import { forgetAbandonedSignIn, hasAbandonedSignIn, signOut, useAuth } from "../../spotify/auth";

const WRONG = "0123456789abcdef0123456789abcdef";
const RIGHT = "fedcba9876543210fedcba9876543210";

/** The landing page, where signed-out people see both, with the set-up screen they lead to. */
function renderLanding() {
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<MemoryRouter initialEntries={["/"]}>
				<Routes>
					<Route path="/" element={<Landing />} />
					<Route path="/setup" element={<Setup />} />
				</Routes>
			</MemoryRouter>
		</QueryClientProvider>,
	);
}

function pend(createdAt = Date.now()) {
	localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v".repeat(64), state: "s1", redirectUri: "http://127.0.0.1:5173/callback", createdAt }));
}

beforeEach(() => {
	signOut();
	useSettings.setState({ clientId: WRONG });
});
afterEach(() => {
	signOut();
	useSettings.setState({ clientId: "" });
});

describe("maskClientId", () => {
	it("keeps the first and last four characters", () => {
		expect(maskClientId(WRONG)).toBe("0123…cdef");
		expect(maskClientId(`  ${RIGHT} `)).toBe("fedc…3210");
	});

	it("leaves short values alone (nothing to hide, and nothing to mistake)", () => {
		expect(maskClientId("abc")).toBe("abc");
	});
});

describe("abandoned sign-ins", () => {
	it("count only while the pending sign-in is fresh and well-formed", () => {
		expect(hasAbandonedSignIn()).toBe(false);
		pend();
		expect(hasAbandonedSignIn()).toBe(true);
		pend(Date.now() - 11 * 60_000);
		expect(hasAbandonedSignIn()).toBe(false);
		localStorage.setItem("ss.auth.pending", JSON.stringify({ state: 42 }));
		expect(hasAbandonedSignIn()).toBe(false);
	});

	it("can be forgotten", () => {
		pend();
		forgetAbandonedSignIn();
		expect(hasAbandonedSignIn()).toBe(false);
	});
});

describe("the Client ID and sign-in problems on the landing page", () => {
	it("shows the ID in use, shortened, and Change opens the set-up screen ready to edit it", async () => {
		const user = userEvent.setup();
		renderLanding();
		expect(screen.getByText("0123…cdef")).toBeInTheDocument();
		await user.click(screen.getByRole("link", { name: "Change Client ID" }));
		const field = await screen.findByLabelText("Client ID");
		expect(field).toHaveValue(WRONG);
		// Focused with the old ID selected, so a paste replaces it.
		expect(field).toHaveFocus();
		expect((field as HTMLInputElement).selectionStart).toBe(0);
		expect((field as HTMLInputElement).selectionEnd).toBe(WRONG.length);
	});

	it("shows nothing about a Client ID before one is set", () => {
		useSettings.setState({ clientId: "" });
		renderLanding();
		expect(screen.queryByRole("link", { name: "Change Client ID" })).not.toBeInTheDocument();
	});

	it("a failed sign-in offers to check the Client ID, with the redirect URI to compare", async () => {
		const user = userEvent.setup();
		useAuth.setState({ error: "Sign-in timed out. Please try again.", signInFailed: true });
		renderLanding();
		const alert = screen.getByRole("alert");
		expect(alert).toHaveTextContent("Sign-in timed out");
		expect(alert).toHaveTextContent("http://localhost:3000/callback");
		expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Check your Client ID" }));
		expect(await screen.findByLabelText("Client ID")).toHaveFocus();
	});

	it("an ended session explains itself without blaming the Client ID", () => {
		signOut("Your Spotify session expired. Please sign in again.");
		renderLanding();
		expect(screen.getByRole("alert")).toHaveTextContent("session expired");
		expect(screen.queryByRole("button", { name: "Check your Client ID" })).not.toBeInTheDocument();
	});

	it("coming back from Spotify without signing in explains INVALID_CLIENT, until dismissed", async () => {
		const user = userEvent.setup();
		pend();
		renderLanding();
		const hint = screen.getByRole("status");
		expect(hint).toHaveTextContent("Sign-in didn't finish");
		expect(hint).toHaveTextContent("INVALID_CLIENT");
		await user.click(screen.getByRole("button", { name: "Dismiss" }));
		expect(screen.queryByText("Sign-in didn't finish")).not.toBeInTheDocument();
		expect(hasAbandonedSignIn()).toBe(false);
	});
});
