import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { signOut, useAuth } from "../spotify/auth";
import Setup from "./Setup";

const WRONG = "0123456789abcdef0123456789abcdef";
const RIGHT = "fedcba9876543210fedcba9876543210";

function renderSetup() {
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<MemoryRouter>
				<Setup />
			</MemoryRouter>
		</QueryClientProvider>,
	);
}

beforeEach(() => {
	signOut();
	useSettings.setState({ clientId: WRONG });
});
afterEach(() => {
	signOut();
	useAuth.setState({ signingIn: false });
	useSettings.setState({ clientId: "" });
});

describe("<Setup />", () => {
	it("asks for a Client ID when there's none, rather than calling an empty field wrong", async () => {
		const user = userEvent.setup();
		useSettings.setState({ clientId: "" });
		renderSetup();
		const field = screen.getByLabelText("Client ID");
		await user.click(field);
		await user.tab();
		expect(field).toHaveAttribute("aria-invalid", "false");
		expect(field).toHaveAccessibleDescription(/Stored only on this device/);
		await user.click(screen.getByRole("button", { name: "Save and sign in" }));
		expect(field).toHaveFocus();
		expect(field).toHaveAttribute("aria-invalid", "true");
		expect(field).toHaveAccessibleDescription(/Paste your Client ID here first/);
		expect(useAuth.getState().status).toBe("signed-out");
	});

	it("can clear a saved ID, and says so next to the field when what's typed is wrong", async () => {
		const user = userEvent.setup();
		renderSetup();
		const field = screen.getByLabelText("Client ID");
		await user.click(screen.getByRole("button", { name: "Clear saved ID" }));
		expect(useSettings.getState().clientId).toBe("");
		expect(field).toHaveValue("");
		expect(field).toHaveFocus();
		expect(screen.queryByRole("button", { name: "Clear saved ID" })).not.toBeInTheDocument();
		await user.type(field, "not-an-id");
		await user.click(screen.getByRole("button", { name: "Save and sign in" }));
		expect(field).toHaveFocus();
		expect(field).toHaveAttribute("aria-invalid", "true");
		expect(field).toHaveAccessibleDescription(/doesn't look right.*numbers and the letters a to f/);
		expect(useSettings.getState().clientId).toBe("");
	});

	it("sends people who opened localhost, which Spotify refuses, to the same port on 127.0.0.1", () => {
		renderSetup();
		expect(screen.getByText(/doesn't accept/)).toHaveTextContent("Open this app at http://127.0.0.1:3000 instead.");
	});

	it("takes the ID out of the pasted address of the app's dashboard page", async () => {
		const user = userEvent.setup();
		renderSetup();
		const field = screen.getByLabelText("Client ID");
		await user.clear(field);
		await user.click(field);
		await user.paste(`https://developer.spotify.com/dashboard/${RIGHT}`);
		expect(field).toHaveValue(RIGHT);
	});

	it("while the browser sign-in is open, Wrong Client ID? goes back to the field", async () => {
		const user = userEvent.setup();
		renderSetup();
		useAuth.setState({ signingIn: true });
		await user.click(await screen.findByRole("button", { name: "Wrong Client ID?" }));
		const field = screen.getByLabelText("Client ID");
		expect(field).toHaveFocus();
		expect(screen.getByRole("status")).toHaveTextContent("0123…cdef");
	});

	it("says in the first step, before the trip to Spotify, that creating an app needs Premium and what to do without it", () => {
		renderSetup();
		const [first] = screen.getAllByRole("listitem");
		expect(first).toHaveTextContent("Create a free Spotify app");
		expect(first).toHaveTextContent(/needs Spotify Premium; if yours doesn't have it, someone with Premium can create the app and add you in step 3/);
	});

	it("says to save Spotify's form, which otherwise forgets the Redirect URI", () => {
		renderSetup();
		expect(screen.getAllByRole("listitem")[1]).toHaveTextContent(/tick Web API and Web Playback SDK, then choose Save\./);
	});

	it("takes someone given a Client ID straight to the field, once they know its owner has to add them", async () => {
		useSettings.setState({ clientId: "" });
		renderSetup();
		expect(screen.getByText(/Has someone given you a Client ID/)).toHaveTextContent("Ask them to add your Spotify account's email to their app");
		await userEvent.click(screen.getByRole("button", { name: "go straight to the field" }));
		expect(screen.getByLabelText("Client ID")).toHaveFocus();
	});

	it("opens the step-by-step guide on the website, outside the app", async () => {
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		renderSetup();
		await userEvent.click(screen.getByRole("button", { name: "Step-by-step guide" }));
		expect(open).toHaveBeenCalledWith("https://kkkermit.github.io/Statsify/docs/spotify-setup.html", "_blank", expect.stringContaining("noopener"));
	});
});
