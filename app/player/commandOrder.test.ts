import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sleep } from "../lib/sleep";
import { currentSession, signOut } from "../spotify/auth";
import { takeTurn } from "../spotify/pace";
import { SpotifyError } from "../spotify/spotifyError";
import { forgetCommands, inTurn, pressed } from "./commandOrder";

const nextTurn = () => takeTurn("now", currentSession());

/** A request that Spotify answers after `ms`. */
async function request(ms: number) {
	const turn = await nextTurn();
	await sleep(ms);
	turn.accepted();
	turn.over();
}

beforeEach(() => {
	vi.useFakeTimers();
	// A new session starts without the last one's rate limit.
	signOut();
});
afterEach(() => {
	forgetCommands();
	vi.useRealTimers();
});

it.each([1_900, 4_000])(
	"commands pressed during a rate limit arrive in order, with Spotify's first answer after it taking %i ms",
	async (answerMs) => {
		const refused = await nextTurn();
		refused.refused(new SpotifyError("API rate limit exceeded", 429, "rate_limited", 1));
		refused.over();
		void request(answerMs);
		const arrived: string[] = [];
		const press = (name: string, ms: number) =>
			inTurn(pressed("volume"), () => request(ms).then(() => arrived.push(name)));
		void press("quiet", 1_000);
		void press("loud", 10);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(arrived).toEqual(["quiet", "loud"]);
	},
);

it("a command that gets no answer holds the next one up for three seconds, not until it fails", async () => {
	void inTurn(pressed("volume"), () => request(20_000));
	const loud = vi.fn(async () => {});
	void inTurn(pressed("volume"), loud);
	await vi.advanceTimersByTimeAsync(2_900);
	expect(loud).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(200);
	expect(loud).toHaveBeenCalled();
});
