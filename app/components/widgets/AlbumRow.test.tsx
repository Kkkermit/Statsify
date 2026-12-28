import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as releases from "../../releases/useReleases";
import type { WidgetInstance } from "../../settings/layout";
import { enterDemo, signOut } from "../../spotify/auth";
import * as endpoints from "../../spotify/endpoints";
import { renderWithProviders, testWidget as widget } from "../testUtils";
import { NewReleasesWidget } from "./NewReleasesWidget";
import { TopAlbumsWidget } from "./TopAlbumsWidget";

describe("an album with no artist to name", () => {
	beforeEach(() => enterDemo());
	afterEach(() => {
		signOut();
		vi.restoreAllMocks();
	});

	it("is described without a stray dot, in Top albums and in New releases", async () => {
		const none = { id: "a1", name: "Untitled", uri: "spotify:album:a1", images: [], artists: [], releaseYear: 2020 };
		vi.spyOn(endpoints, "getTopTracks").mockResolvedValue([{ id: "t1", name: "Song", artists: [], album: none }] as never);
		vi.spyOn(releases, "useReleases").mockReturnValue({
			...releases.useReleasesView.getState(),
			ready: true,
			releases: [{ ...none, kind: "album", date: "2026-12-01", day: Date.now() - 86_400_000, tracks: 9, foundAt: 1 }],
		});
		const props = (type: WidgetInstance["type"]) => ({ widget: widget(type), options: {}, day: Date.now() });
		renderWithProviders(
			<>
				<TopAlbumsWidget {...props("top-albums")} />
				<NewReleasesWidget {...props("new-releases")} />
			</>,
		);
		const links = () => screen.getAllByRole("link", { name: "Untitled" });
		await waitFor(() => expect(links()).toHaveLength(2));
		for (const link of links()) expect(link.nextElementSibling?.textContent).toMatch(/^(2020|Album) · /);
	});
});
