/**
 * Starts the Spotify app hidden when there's nothing to play on (desktop), waits for it to come
 * online as a Spotify Connect device and hands that back.
 */
import { devlog } from "../lib/devlog";
import { IS_DESKTOP, launchSpotifyHidden } from "../lib/platform";
import { sleep } from "../lib/sleep";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import * as api from "../spotify/endpoints";
import type { Device } from "../spotify/types";

export const AUTOSTART = {
	pollMs: 1_000,
	/** A cold start on a slow PC can take about 10 s. */
	timeoutMs: 25_000,
	/** Within this time of a start, only wait: Spotify may still be coming online. */
	cooldownMs: 30_000,
} as const;

type UsableDevice = Device & { id: string };

export type AutostartOutcome = { device: UsableDevice } | { error: "not_installed" | "failed" | "timeout" | "cancelled"; message?: string };

let inFlight: { promise: Promise<AutostartOutcome>; isCancelled: () => boolean } | null = null;
/** Only moves forward: the wall clock can be set back. */
const clock = () => performance.now();
let lastLaunchAt = Number.NEGATIVE_INFINITY;

export function canAutostart(): boolean {
	return IS_DESKTOP && useAuth.getState().status === "signed-in" && useSettings.getState().startSpotifyHidden;
}

export function isComputer(d: Device | undefined | null): d is UsableDevice {
	return Boolean(d && d.id && !d.isRestricted && d.type.toLowerCase() === "computer");
}

/** `promise`, or `fallback` if it hasn't settled after `ms`. */
function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<T>((resolve) => {
		timer = setTimeout(() => resolve(fallback), ms);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function attempt(isCancelled: () => boolean): Promise<AutostartOutcome> {
	if (clock() - lastLaunchAt >= AUTOSTART.cooldownMs) {
		const launched = await launchSpotifyHidden();
		devlog.info("autostart", launched.ok ? `Spotify start requested (${launched.via})` : `Couldn't start Spotify: ${launched.reason}`, launched);
		if (!launched.ok) return launched.reason === "not_installed" ? { error: "not_installed" } : { error: "failed", message: launched.message };
		lastLaunchAt = clock();
	}
	const deadline = clock() + AUTOSTART.timeoutMs;
	while (clock() < deadline) {
		await sleep(AUTOSTART.pollMs);
		if (isCancelled()) return { error: "cancelled" };
		// A request that hangs, or sits out a rate limit, mustn't hold the wait past its deadline.
		const devices = await within(
			api.getDevices().catch((): Device[] => []),
			Math.max(AUTOSTART.pollMs, deadline - clock()),
			[],
		);
		if (isCancelled()) return { error: "cancelled" };
		const device = devices.find(isComputer);
		if (device) {
			devlog.info("autostart", `Spotify is online (${device.type})`);
			// If it goes away later, the next Play may start it again at once.
			lastLaunchAt = Number.NEGATIVE_INFINITY;
			return { device };
		}
	}
	devlog.warn("autostart", "Spotify didn't come online in time");
	return { error: "timeout" };
}

/** Calls made while an attempt is running share it. `isCancelled` ends the wait (a sign-out, say). */
export function startSpotifyHidden(isCancelled: () => boolean = () => false): Promise<AutostartOutcome> {
	// One from a session that has ended is finishing as "cancelled": don't join it.
	if (!inFlight || inFlight.isCancelled()) {
		const entry = {
			isCancelled,
			promise: attempt(isCancelled).finally(() => {
				if (inFlight === entry) inFlight = null;
			}),
		};
		inFlight = entry;
	}
	return inFlight.promise;
}

export function resetAutostartForTests(): void {
	inFlight = null;
	lastLaunchAt = Number.NEGATIVE_INFINITY;
}
