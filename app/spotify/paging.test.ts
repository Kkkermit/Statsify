import { afterEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { signOut, useAuth } from "./auth";
import { collectPages } from "./paging";

const API = "https://api.spotify.com/v1";

function signIn() {
	useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: Date.now() + 3_600_000, scope: "" },
		error: null,
	});
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

/**
 * A fake paged endpoint of `count` numbered items. `answer` can replace an answer, by offset. Later
 * pages answer sooner, so they arrive out of order.
 */
function pagedList(count: number, answer: (offset: number) => Response | undefined = () => undefined) {
	const seen: string[] = [];
	let inFlight = 0;
	let mostInFlight = 0;
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		seen.push(url.pathname + url.search);
		const offset = Number(url.searchParams.get("offset") ?? 0);
		const limit = Number(url.searchParams.get("limit") ?? 20);
		inFlight++;
		mostInFlight = Math.max(mostInFlight, inFlight);
		await new Promise((r) => setTimeout(r, Math.max(1, 30 - offset / 50)));
		inFlight--;
		const replaced = answer(offset);
		if (replaced) return replaced;
		const items = Array.from({ length: Math.max(0, Math.min(limit, count - offset)) }, (_, i) => offset + i);
		const next =
			offset + limit < count
				? `${API}${url.pathname.replace("/v1", "")}?offset=${offset + limit}&limit=${limit}&additional_types=track,episode`
				: null;
		return new Response(JSON.stringify({ items, total: count, limit, offset, next }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	});
	vi.stubGlobal("fetch", fetchMock);
	return { seen, fetchMock, mostInFlight: () => mostInFlight };
}

afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

describe("collectPages, by next links", () => {
	it("follows next links across pages", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(json({ items: [1, 2], next: "https://api.spotify.com/v1/me/tracks?offset=2", total: 3 }))
			.mockResolvedValueOnce(json({ items: [3], next: null, total: 3 }));
		vi.stubGlobal("fetch", fetchMock);
		const progress: number[] = [];
		const { items, total } = await collectPages<number>("/me/tracks", { onPage: (n) => progress.push(n) });
		expect(items).toEqual([1, 2, 3]);
		expect(total).toBe(3);
		expect(progress).toEqual([2, 3]);
		expect(fetchMock.mock.calls[1][0]).toBe("https://api.spotify.com/v1/me/tracks?offset=2");
	});

	it("stops at an empty page even when its next link leads back to itself", async () => {
		signIn();
		let calls = 0;
		// Gives up after 20 pages, so the test ends either way.
		const fetchMock = vi.fn(async () => json({ items: [], next: ++calls < 20 ? "https://api.spotify.com/v1/me/tracks?offset=0" : null, total: 0 }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(collectPages("/me/tracks", { max: 10_000 })).resolves.toEqual({ items: [], total: 0 });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("never sends the token anywhere but the Web API, whatever a next link says", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(json({ items: [1], next: "https://evil.example/steal?x=1" }))
			.mockResolvedValueOnce(json({ items: [2], next: "//evil.example/steal" }))
			.mockResolvedValueOnce(json({ items: [3], next: "https://api.spotify.com/v1@evil.example/" }))
			.mockResolvedValueOnce(json({ items: [4], next: null }));
		vi.stubGlobal("fetch", fetchMock);
		await collectPages("/me/tracks");
		for (const [url] of fetchMock.mock.calls as [string][]) expect(new URL(url).origin).toBe("https://api.spotify.com");
	});

	it("stops when another account signs in, instead of reading that account's pages", async () => {
		signIn();
		let page = 0;
		const fetchMock = vi.fn(async () => {
			signOut();
			signIn();
			page += 1;
			return json({ items: [page], next: page < 3 ? `https://api.spotify.com/v1/me/tracks?offset=${page}` : null, total: 3 });
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(collectPages("/me/tracks")).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe("collectPages, a few pages at a time", () => {
	it("asks for the rest by offset once the first page gives the total, and reports it in order", async () => {
		signIn();
		const list = pagedList(1_030);
		const reports: number[][] = [];
		const { items, total } = await collectPages<number>("/playlists/p/items?limit=50&additional_types=track,episode", {
			max: 10_000,
			concurrency: 3,
			onPage: (loaded, _total, so) => reports.push([loaded, so.length, so[so.length - 1]]),
		});
		expect(items).toEqual(Array.from({ length: 1_030 }, (_, i) => i));
		expect(total).toBe(1_030);
		expect(list.seen).toHaveLength(21);
		expect(list.mostInFlight()).toBe(3);
		const offsets = list.seen.slice(1).map((p) => Number(new URL(p, API).searchParams.get("offset")));
		expect([...offsets].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => (i + 1) * 50));
		expect(
			list.seen.slice(1).every((p) => new URL(p, API).searchParams.get("additional_types") === "track,episode"),
		).toBe(true);
		// Each report is a longer run from the start.
		for (const [loaded, length, last] of reports) {
			expect(length).toBe(loaded);
			expect(last).toBe(loaded - 1);
		}
		expect(reports.map(([loaded]) => loaded)).toEqual([...reports.map(([loaded]) => loaded)].sort((a, b) => a - b));
		expect(reports.at(-1)?.[0]).toBe(1_030);
	});

	it("stops at the most it was asked for", async () => {
		signIn();
		const list = pagedList(20_000);
		const { items, total } = await collectPages<number>("/me/tracks?limit=50", { max: 120, concurrency: 3 });
		expect(items).toHaveLength(120);
		expect(total).toBe(20_000);
		expect(list.seen).toHaveLength(3);
	});

	it("waits out a rate limit in the middle and still gets every page", async () => {
		signIn();
		let limited = 0;
		pagedList(400, (offset) => {
			if (offset !== 150 || limited++) return undefined;
			return new Response(JSON.stringify({ error: { status: 429, message: "API rate limit exceeded" } }), {
				status: 429,
				headers: { "Retry-After": "0" },
			});
		});
		const { items } = await collectPages<number>("/me/tracks?limit=50", { max: 10_000, concurrency: 3 });
		expect(items).toEqual(Array.from({ length: 400 }, (_, i) => i));
		expect(limited).toBe(2);
	});

	it("gives up on the whole list when a page fails, without asking for more", async () => {
		signIn();
		const list = pagedList(2_000, (offset) =>
			offset === 100
				? new Response(JSON.stringify({ error: { status: 403, message: "Forbidden" } }), { status: 403 })
				: undefined,
		);
		await expect(collectPages("/me/tracks?limit=50", { max: 10_000, concurrency: 3 })).rejects.toMatchObject({
			status: 403,
		});
		const asked = list.seen.length;
		await new Promise((r) => setTimeout(r, 100));
		expect(list.seen.length).toBe(asked);
		expect(asked).toBeLessThan(10);
	});

	it("stops every page when the caller does", async () => {
		signIn();
		const list = pagedList(2_000);
		const controller = new AbortController();
		const loading = collectPages("/me/tracks?limit=50", {
			max: 10_000,
			concurrency: 3,
			signal: controller.signal,
			onPage: (loaded) => loaded >= 150 && controller.abort(),
		});
		await expect(loading).rejects.toBeDefined();
		const asked = list.seen.length;
		await new Promise((r) => setTimeout(r, 100));
		expect(list.seen.length).toBe(asked);
	});

	it("sends no page after the session it started in ends", async () => {
		signIn();
		const list = pagedList(2_000);
		let switched = false;
		const loading = collectPages("/me/tracks?limit=50", {
			max: 10_000,
			concurrency: 3,
			onPage: (loaded) => {
				if (loaded > 50 && !switched) {
					switched = true;
					signOut();
					signIn();
				}
			},
		});
		await expect(loading).rejects.toMatchObject({ name: "AuthError", code: "cancelled" });
		const asked = list.seen.length;
		await new Promise((r) => setTimeout(r, 100));
		expect(list.seen.length).toBe(asked);
		expect(asked).toBeLessThan(8);
	});

	it("hands over nothing that arrives after the session it was asked for in", async () => {
		signIn();
		vi.stubGlobal("fetch", async () => {
			const answer = json({ items: [1, 2], total: 2, next: null });
			// Another account signs in while the answer is read.
			const read = answer.text.bind(answer);
			answer.text = async () => {
				signOut();
				signIn();
				return read();
			};
			return answer;
		});
		const onPage = vi.fn();
		await expect(collectPages("/me/tracks?limit=50", { onPage })).rejects.toMatchObject({ name: "AuthError", code: "cancelled" });
		expect(onPage).not.toHaveBeenCalled();
	});

	it("follows on to songs added while it loads, as next links one by one would", async () => {
		signIn();
		let count = 100;
		const list = pagedList(0, (offset) => {
			// Added once the first page has been read.
			if (offset === 0) setTimeout(() => (count = 170));
			const items = Array.from({ length: Math.max(0, Math.min(50, count - offset)) }, (_, i) => offset + i);
			const next = offset + 50 < count ? `${API}/playlists/p/items?offset=${offset + 50}&limit=50` : null;
			return new Response(JSON.stringify({ items, total: count, limit: 50, offset, next }), { status: 200 });
		});
		const { items, total } = await collectPages<number>("/playlists/p/items?limit=50", { max: 10_000, concurrency: 3 });
		expect(items).toEqual(Array.from({ length: 170 }, (_, i) => i));
		expect(total).toBe(170);
		expect(list.seen).toHaveLength(4);
	});

	it("follows next links one by one when the first page gives no total", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify({ items: [1, 2], next: `${API}/me/following?after=2` })))
			.mockResolvedValueOnce(new Response(JSON.stringify({ items: [3], next: null })));
		vi.stubGlobal("fetch", fetchMock);
		await expect(collectPages("/me/following", { max: 100, concurrency: 3 })).resolves.toEqual({
			items: [1, 2, 3],
			total: null,
		});
		expect(String(fetchMock.mock.calls[1][0])).toBe(`${API}/me/following?after=2`);
	});
});
