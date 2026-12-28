import { screen } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import { expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import Top from "./Top";

/** Presses the link to Top charts once more, after the redirect has gone and before it has got there. */
function PressAgain() {
	const navigate = useNavigate();
	const { pathname } = useLocation();
	const pressed = useRef(false);
	useEffect(() => {
		if (pathname !== "/top" || pressed.current) return;
		pressed.current = true;
		void navigate("/top");
	});
	return null;
}

it("opens the top tracks however often its link is pressed", async () => {
	renderWithProviders(
		<>
			<Top />
			<PressAgain />
		</>,
		{ route: "/top", path: "/top/:kind?" },
	);
	expect(await screen.findByRole("heading", { level: 1, name: "Your top tracks" })).toBeInTheDocument();
});
