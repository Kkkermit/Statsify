import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type { Track } from "../spotify/types";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getTrack: vi.fn(),
	getTopTracks: vi.fn(async () => []),
	getTopArtists: vi.fn(async () => []),
}));

const api = await import("../spotify/endpoints");
const { useAuth } = await import("../spotify/auth");
const { EntityArt } = await import("../components/history/EntityArt");
const { resetArtSession } = await import("./art");

const watched = new Set<Element>();
let report: (entries: { target: Element; isIntersecting: boolean }[]) => void;
/** Scrolls so that exactly these rows are near the screen. */
const scrollTo = (rows: number[]) =>
	act(() =>
		report(
			[...watched].map((target) => ({
				target,
				isIntersecting: rows.includes(Number(target.closest("li")?.dataset.row)),
			})),
		),
	);

const id = (row: number) => `song${row}x`.padEnd(22, "0");
const song = (songId: string) =>
	({
		id: songId,
		name: songId,
		album: { id: "al", images: [{ url: `https://i.scdn.co/image/${songId}`, width: 300, height: 300 }] },
		artists: [],
	}) as unknown as Track;
const asked = () => vi.mocked(api.getTrack).mock.calls.map(([songId]) => songId);
const soon = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

function List({ rows }: { rows: number }) {
	return (
		<ul>
			{Array.from({ length: rows }, (_, i) => (
				<li key={i} data-row={i}>
					<EntityArt
						row={{ ref: { kind: "track", track: i }, uri: `spotify:track:${id(i)}`, image: null, name: `Song ${i}` }}
					/>
				</li>
			))}
		</ul>
	);
}

beforeAll(() => {
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(listener: typeof report) {
				report = listener;
			}
			observe = (el: Element) => watched.add(el);
			unobserve = (el: Element) => watched.delete(el);
		},
	);
});
beforeEach(() => {
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
	});
});
afterEach(() => {
	useAuth.setState({ status: "signed-out", tokens: null });
	localStorage.clear();
	resetArtSession();
	vi.mocked(api.getTrack).mockReset();
});

it("looks up the pictures of rows near the screen only, and stops watching those that have one", async () => {
	vi.mocked(api.getTrack).mockImplementation(async (songId) => song(songId));
	const { container } = render(<List rows={50} />);
	await soon();
	expect(asked()).toEqual([]);
	scrollTo([0, 1, 2]);
	await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(3));
	expect(asked()).toEqual([id(0), id(1), id(2)]);
	expect(watched.size).toBe(47);
});

it("never asks for a row scrolled past before its turn", async () => {
	const answers: (() => void)[] = [];
	vi.mocked(api.getTrack).mockImplementation(
		(songId) => new Promise((resolve) => answers.push(() => resolve(song(songId)))),
	);
	render(<List rows={50} />);
	scrollTo([0, 1, 2, 3, 4, 5]);
	await soon();
	expect(asked()).toHaveLength(3);
	scrollTo([40, 41]);
	answers.forEach((answer) => answer());
	await soon();
	expect(asked()).toEqual([id(0), id(1), id(2), id(40), id(41)]);
});

it("asks for nothing once the list is gone", async () => {
	const answers: (() => void)[] = [];
	vi.mocked(api.getTrack).mockImplementation(
		(songId) => new Promise((resolve) => answers.push(() => resolve(song(songId)))),
	);
	const { unmount } = render(<List rows={7} />);
	scrollTo([0, 1, 2, 3, 4, 5, 6]);
	await soon();
	unmount();
	answers.forEach((answer) => answer());
	await soon();
	expect(asked()).toHaveLength(3);
	expect(watched.size).toBe(0);
});
