import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answeredAgain } from "./again";
import { currentSession, signOut, useAuth } from "./auth";
import { onRateLimit, rateLimited, takeTurn, type Turn, type Urgency } from "./pace";
import { SpotifyError } from "./spotifyError";

vi.mock("./again", () => ({ answeredAgain: vi.fn() }));

const KEY = "ss.rate-limit";
const limited = (retryAfter: number | null = null, reason: string | null = null) =>
	new SpotifyError("API rate limit exceeded", 429, "rate_limited", retryAfter, reason);

function signIn(login: string) {
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "", login },
		error: null,
		session: currentSession(),
	});
}

/** The requests of this test that have gone out, in order. */
let gone: { name: string; at: number; turn: Turn }[] = [];
let failed: { name: string; error: unknown }[] = [];
const names = () => gone.map((g) => g.name);
const turnOf = (name: string) => gone.find((g) => g.name === name)?.turn as Turn;

function ask(name: string, urgency: Urgency, signal?: AbortSignal, pressed?: boolean) {
	const session = currentSession();
	void takeTurn(urgency, session, signal, pressed).then(
		// As the client does: a turn that comes after its session has ended sends nothing.
		(turn) => session === currentSession() && gone.push({ name, at: performance.now(), turn }),
		(error: unknown) => failed.push({ name, error }),
	);
}
const askMany = (count: number, urgency: Urgency) => {
	for (let i = 0; i < count; i++) ask(`${urgency}${i}`, urgency);
};
/** Spotify answers whatever is out. */
const answerAll = () => gone.forEach(({ turn }) => (turn.accepted(), turn.over()));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Time passing with each request answered within 50 ms. */
async function answering(ms: number) {
	for (let t = 0; t < ms; t += 50) {
		answerAll();
		await pass(50);
	}
}
const heard: number[] = [];
let stopHearing: () => void;
let test = 0;

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(Math, "random").mockReturnValue(0);
	gone = [];
	failed = [];
	heard.length = 0;
	vi.mocked(answeredAgain).mockClear();
	stopHearing = onRateLimit((wait) => heard.push(wait));
	signOut();
	signIn(`login${++test}`);
});

afterEach(() => {
	stopHearing();
	signOut();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("requests taking turns", () => {
	it("lets a page's requests go at once, and pictures a few at a time behind them", async () => {
		askMany(8, "background");
		askMany(5, "page");
		await pass(0);
		// The first picture had nothing ahead of it.
		expect(names()).toEqual(["background0", "page0", "page1", "page2", "page3", "page4"]);
		await answering(1_000);
		expect(names().slice(6)).toEqual(Array.from({ length: 7 }, (_, i) => `background${i + 1}`));
		const pictures = gone.filter((g) => g.name.startsWith("background")).map((g) => g.at);
		pictures.slice(1).forEach((at, i) => expect(at - pictures[i]).toBeGreaterThanOrEqual(100));
	});

	it("never holds up a press, however much is out", async () => {
		askMany(30, "bulk");
		await pass(0);
		expect(gone).toHaveLength(6);
		ask("pause", "now");
		await pass(0);
		expect(names()).toContain("pause");
	});

	it("keeps within a number every 30 seconds, with room left for a page while a long list loads", async () => {
		askMany(200, "bulk");
		await answering(20_000);
		const first = gone.length;
		expect(first).toBeGreaterThan(60);
		ask("album", "page");
		await pass(0);
		expect(names()).toContain("album");
		await answering(20_000);
		// 10,000 songs, in under 40 seconds.
		expect(gone).toHaveLength(201);
		const times = gone.map((g) => g.at);
		for (const from of times)
			expect(times.filter((at) => at >= from && at < from + 30_000).length).toBeLessThanOrEqual(161);
	});

	it("slows a very long list down rather than stopping it once the room is gone", async () => {
		askMany(200, "bulk");
		await answering(100_000);
		expect(gone).toHaveLength(200);
		const times = gone.map((g) => g.at);
		times.slice(1).forEach((at, i) => expect(at - times[i]).toBeLessThan(2_000));
	});

	it("goes on without a request that never gets an answer", async () => {
		askMany(5, "background");
		await pass(1_000);
		expect(gone).toHaveLength(3);
		await pass(5_000);
		expect(gone).toHaveLength(5);
	});

	it("sends nothing for a caller that stopped wanting it", async () => {
		askMany(3, "background");
		const leave = new AbortController();
		ask("left", "background", leave.signal);
		await pass(500);
		leave.abort(new Error("left the page"));
		await answering(2_000);
		expect(names()).toEqual(["background0", "background1", "background2"]);
		expect(failed).toMatchObject([{ name: "left", error: { message: "left the page" } }]);
	});
});

describe("Spotify refusing requests (429)", () => {
	it("waits as long as it asks, then tries one request before the others follow", async () => {
		askMany(4, "page");
		await pass(0);
		expect(gone.map(({ turn }) => turn.refused(limited(7)))).toEqual([true, true, true, true]);
		gone.forEach(({ turn }) => turn.over());
		expect(rateLimited()).toBe(true);
		gone = [];
		askMany(4, "page");
		ask("play", "now");
		await pass(6_900);
		expect(gone).toHaveLength(0);
		await pass(200);
		expect(names()).toEqual(["play"]);
		expect(answeredAgain).not.toHaveBeenCalled();
		turnOf("play").accepted();
		turnOf("play").over();
		await pass(0);
		expect(gone).toHaveLength(5);
		expect(answeredAgain).toHaveBeenCalledOnce();
	});

	it("lets a press go as soon as the wait is over, whatever a page still waits for", async () => {
		askMany(3, "page");
		await pass(0);
		turnOf("page0").refused(limited(1));
		turnOf("page0").over();
		// The other two, sent before the refusal, stay unanswered.
		ask("pause", "now");
		await pass(1_000);
		expect(names()).toContain("pause");
		turnOf("pause").refused(limited(1));
		turnOf("pause").over();
		ask("cover", "page");
		await pass(1_000);
		expect(names()).toContain("cover");
		ask("play", "now");
		ask("next", "now");
		await pass(0);
		expect(names()).toContain("play");
		// Presses find out one at a time.
		expect(names()).not.toContain("next");
		turnOf("play").accepted();
		turnOf("play").over();
		expect(rateLimited()).toBe(false);
	});

	it("waits longer each time it doesn't say how long, counting requests refused together once", async () => {
		const waits: number[] = [];
		askMany(3, "page");
		for (let i = 0; i < 5; i++) {
			await pass(0);
			const now = performance.now();
			const out = gone.splice(0);
			out.forEach(({ turn }) => turn.refused(limited()));
			out.forEach(({ turn }) => turn.over());
			ask("again", "page");
			while (!gone.length) await pass(100);
			waits.push(Math.round((gone[0].at - now) / 1000));
		}
		expect(waits).toEqual([1, 2, 4, 8, 16]);
	});

	it("doesn't take a wait of 0 at its word for ever", async () => {
		let sent = 0;
		for (const end = performance.now() + 60_000; performance.now() < end;) {
			ask("again", "page");
			while (!gone.length) await pass(50);
			sent++;
			const { turn } = gone.splice(0)[0];
			if (!turn.refused(limited(0))) break;
			turn.over();
		}
		expect(sent).toBeLessThan(10);
	});

	it("an answer to a request sent before the refusal doesn't end the wait", async () => {
		askMany(2, "page");
		await pass(0);
		turnOf("page0").refused(limited(5));
		turnOf("page1").accepted();
		expect(rateLimited()).toBe(true);
		expect(heard).toEqual([5]);
	});

	it("sends fewer for a while after it", async () => {
		ask("first", "page");
		await pass(0);
		turnOf("first").refused(limited(1));
		turnOf("first").over();
		askMany(100, "bulk");
		await answering(25_000);
		expect(gone.length).toBeGreaterThan(45);
		expect(gone.length).toBeLessThanOrEqual(61);
	});

	it("says nothing to people when only pictures wait", async () => {
		ask("picture", "background");
		await pass(0);
		turnOf("picture").refused(limited(5));
		expect(heard).toEqual([]);
	});

	it.each([
		["a page is opened", "page", false],
		["something is pressed", "now", true],
	] as const)("says how much of a wait only pictures had met is left once %s", async (_, urgency, pressed) => {
		ask("picture", "background");
		await pass(0);
		turnOf("picture").refused(limited(20));
		await pass(5_000);
		ask("a look at the player", "now");
		expect(heard).toEqual([]);
		ask("first", urgency, undefined, pressed);
		ask("second", urgency, undefined, pressed);
		expect(heard).toEqual([15]);
	});
});

describe("a long wait, or a used-up quota", () => {
	async function refuse(error: SpotifyError) {
		ask("first", "page");
		await pass(0);
		ask("waiting", "background");
		ask("waiting too", "background");
		const again = turnOf("first").refused(error);
		turnOf("first").over();
		await pass(0);
		return again;
	}

	it("fails everything at once, and asks again every five minutes", async () => {
		expect(await refuse(limited(7_200))).toBe(false);
		ask("page", "page");
		await pass(0);
		expect(failed.map((f) => f.name)).toContain("page");
		expect(failed.at(-1)?.error).toMatchObject({ code: "rate_limited", retryAfter: 7_200 });
		gone = [];
		await pass(299_000);
		ask("early", "now");
		await pass(2_000);
		expect(gone).toHaveLength(0);
		askMany(3, "page");
		await pass(0);
		// One finds out.
		expect(names()).toEqual(["page0"]);
	});

	it("outlives a reload, for the same sign-in only", async () => {
		await refuse(limited(3_600, "QUOTA_EXCEEDED"));
		const stored = localStorage.getItem(KEY) as string;
		expect(JSON.parse(stored)).toMatchObject({ login: `login${test}`, retryAfter: 3_600, reason: "QUOTA_EXCEEDED" });
		// A new page has a scheduler of its own.
		vi.resetModules();
		const auth = await import("./auth");
		const fresh = await import("./pace");
		const again = (login: string) => {
			localStorage.setItem(KEY, stored);
			auth.useAuth.setState({
				status: "signed-in",
				tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "", login },
				session: auth.currentSession(),
			});
		};
		again(`login${test}`);
		await expect(fresh.takeTurn("page", auth.currentSession())).rejects.toMatchObject({ reason: "QUOTA_EXCEEDED" });
		auth.signOut();
		again("someone else");
		await expect(fresh.takeTurn("page", auth.currentSession())).resolves.toBeDefined();
		expect(localStorage.getItem(KEY)).toBeNull();
	});

	it("that may be over by the time the app opens again is found out by one request, not by a page's worth", async () => {
		await refuse(limited(3_600, "QUOTA_EXCEEDED"));
		const { tokens } = useAuth.getState();
		await pass(301_000);
		vi.resetModules();
		const auth = await import("./auth");
		const fresh = await import("./pace");
		auth.useAuth.setState({ status: "signed-in", tokens, session: auth.currentSession() });
		const sent: Turn[] = [];
		for (let i = 0; i < 6; i++) void fresh.takeTurn("page", auth.currentSession()).then((turn) => sent.push(turn));
		await pass(0);
		expect(sent).toHaveLength(1);
		sent[0].accepted();
		sent[0].over();
		await pass(0);
		expect(sent).toHaveLength(6);
		expect(localStorage.getItem(KEY)).toBeNull();
	});

	it("is heard by another tab, whose waiting requests fail with it", async () => {
		askMany(5, "background");
		await pass(0);
		const value = JSON.stringify({
			login: `login${test}`,
			until: Date.now() + 200_000,
			retryAfter: null,
			reason: "QUOTA_EXCEEDED",
		});
		localStorage.setItem(KEY, value);
		window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: value }));
		await pass(0);
		expect(failed).toHaveLength(4);
		localStorage.removeItem(KEY);
		window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: null }));
		ask("after", "page");
		await pass(5_000);
		expect(names()).toContain("after");
	});

	it("isn't believed from storage when it makes no sense", async () => {
		const login = `login${test}`;
		const hostile: unknown[] = [
			"later",
			null,
			[],
			{ login, until: "2099" },
			{ login, until: Number.MAX_SAFE_INTEGER, retryAfter: 1 },
			{ login, until: -1 },
			{ until: Date.now() + 100_000 },
			{ login: { toString: login }, until: Date.now() + 100_000 },
		];
		for (const value of hostile) {
			signOut();
			signIn(login);
			localStorage.setItem(KEY, JSON.stringify(value));
			await expect(takeTurn("page", currentSession())).resolves.toBeDefined();
		}
	});

	it("ends when the computer's clock is set back", async () => {
		await refuse(limited(7_200));
		vi.setSystemTime(Date.now() - 86_400_000);
		ask("after", "page");
		// The one still out no longer counts.
		await pass(5_000);
		expect(names()).toContain("after");
	});

	it("ends with the session", async () => {
		await refuse(limited(7_200));
		expect(localStorage.getItem(KEY)).not.toBeNull();
		signOut();
		expect(localStorage.getItem(KEY)).toBeNull();
		signIn("next");
		ask("next account", "page");
		await pass(0);
		expect(names()).toContain("next account");
	});
});
