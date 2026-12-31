/**
 * The order commands reach Spotify in. Of a Pause and a Play sent together, either could be the one
 * that lasts, so each command waits for the answers to those pressed before it.
 */
import { rateLimited } from "../spotify/pace";

/** "toggle" is Play and Pause, "skip" Next and Previous, "jump" a song chosen in Up next, "list" a song or list played. */
type CommandKind = "toggle" | "list" | "skip" | "jump" | "seek" | "shuffle" | "repeat" | "volume" | "queue" | "device";

export interface Command {
	kind: CommandKind;
	press: number;
	/** For Play and Pause, which of the two. */
	playing?: boolean;
}

/** The commands of one session, on their way or waiting for their turn. */
interface Line {
	out: { kind: CommandKind; done: Promise<void> }[];
	/** The newest press of each kind. */
	latest: Map<CommandKind, number>;
	/** What a Play or Pause has just set, until anything else goes out. */
	playing?: boolean;
}

const emptyLine = (): Line => ({ out: [], latest: new Map() });
let line = emptyLine();
let presses = 0;

/** Of these, only the last pressed counts: one still waiting then never goes out. */
const LAST_COUNTS = new Set<CommandKind>(["toggle", "list", "seek", "shuffle", "repeat", "volume", "device"]);

/** Skips can go out together: in any order they get to the same song. */
const independent = (a: CommandKind, b: CommandKind) => (a === b ? a === "skip" : [a, b].some((k) => k === "repeat" || k === "volume"));

/** A command unanswered for this long (a dropped connection takes 20 s to fail) stops holding up the rest. */
const TURN_MS = 3_000;
const LOOK_MS = 500;

/** Notes a press. It counts from now, even if what it sends goes out later. */
export function pressed(kind: CommandKind, playing?: boolean): Command {
	const command = { kind, press: ++presses, playing };
	line.latest.set(kind, command.press);
	return command;
}

/** Sends a command when its turn comes. False if a newer press took its place, or the session changed. */
export async function inTurn({ kind, press, playing }: Command, send: () => Promise<unknown>): Promise<boolean> {
	const mine = line;
	const before = mine.out.filter((c) => !independent(c.kind, kind)).map((c) => c.done);
	let done = () => {};
	const place = { kind, done: new Promise<void>((resolve) => (done = resolve)) };
	mine.out.push(place);
	let timer = 0;
	let left = TURN_MS;
	const leave = () => {
		mine.out = mine.out.filter((c) => c !== place);
		if (!mine.out.length) mine.playing = undefined;
		done();
	};
	const countDown = () => {
		// Waiting out a rate limit, it hasn't gone out yet: those after it would arrive along with it.
		left = rateLimited() ? TURN_MS : left - LOOK_MS;
		if (left > 0) timer = window.setTimeout(countDown, LOOK_MS);
		else leave();
	};
	try {
		if (before.length) await Promise.all(before);
		if (mine !== line || (LAST_COUNTS.has(kind) && mine.latest.get(kind) !== press)) return false;
		// Pause, Play, Pause: the Play never went out, and Spotify would refuse a second Pause.
		if (playing !== undefined && mine.playing === playing) return true;
		// Forgotten first: one that fails may have been carried out all the same.
		mine.playing = undefined;
		timer = window.setTimeout(countDown, LOOK_MS);
		await send();
		if (mine.out.includes(place)) mine.playing = playing;
		return true;
	} finally {
		window.clearTimeout(timer);
		leave();
	}
}

/**
 * Whether a command that changes what the player shows is out. A look at the player answered
 * meanwhile may predate it, and would take the press back on screen.
 */
export const commandOut = () => line.out.some((c) => c.kind !== "queue");

export const queueingSong = () => line.out.some((c) => c.kind === "queue");

/** The session has changed: what is still waiting never goes out. */
export function forgetCommands(): void {
	line = emptyLine();
}
