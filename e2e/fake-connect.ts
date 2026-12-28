/**
 * Spotify Connect in front of the fake Web API: which devices are online, and which one is active.
 */
import type { Page } from "@playwright/test";
import type { FakeDesktop } from "./fake-desktop";
import { empty, json, webApiError } from "./respond";

interface ConnectDevice {
	id: string;
	name: string;
	type: string;
}

/** The Spotify app on this PC, which `spotify_launch_hidden` starts. */
export const THIS_PC: ConnectDevice = { id: "pc-this", name: "DESKTOP-TEST", type: "Computer" };
export const PHONE: ConnectDevice = { id: "phone-1", name: "Pixel Phone", type: "Smartphone" };

/** For `mockSpotify`'s `devices`, so that its player knows every device that may appear. */
export const allDevices = (...extra: ConnectDevice[]) =>
	[THIS_PC, PHONE, ...extra].map((d) => ({ ...d, is_active: false }));

export interface ConnectOptions {
	/** Devices online from the start (default none). */
	online?: ConnectDevice[];
	/** How long after a launch this PC comes online (ms; default 3000); null: never. */
	pcOnlineAfterMs?: number | null;
	/** The first `count` requests for the devices after a launch take `ms`. */
	slowDevicesAfterLaunch?: { ms: number; count: number };
}

interface ConnectRequest {
	at: number;
	method: string;
	path: string;
	params: Record<string, string>;
	body: unknown;
	/** What this fake answered with, or "mock" when it left the request to mockSpotify. */
	status: number | "mock";
}

export interface FakeConnect {
	requests: ConnectRequest[];
	/** The bodies of the requests that moved playback, in order. */
	transfers: () => { device_ids: string[]; play?: boolean }[];
	plays: () => ConnectRequest[];
	/** Bring a device online or take it offline. This PC, once offline, comes back after a launch. */
	setOnline: (device: ConnectDevice, online: boolean) => void;
}

/** Call after `mockSpotify`: the route registered last runs first. */
export async function fakeConnect(
	page: Page,
	desktop: FakeDesktop | null,
	options: ConnectOptions = {},
): Promise<FakeConnect> {
	const pcAfter = options.pcOnlineAfterMs === undefined ? 3_000 : options.pcOnlineAfterMs;
	const isPc = (device: ConnectDevice) => device.id === THIS_PC.id;
	const online = new Map((options.online ?? []).filter((d) => !isPc(d)).map((d) => [d.id, d]));
	const requests: ConnectRequest[] = [];
	let active: string | null = null;
	let slowLeft = options.slowDevicesAfterLaunch?.count ?? 0;
	const goodLaunches = () => desktop?.launches.filter((l) => l.behaviour === "ok" || l.behaviour === "slow") ?? [];
	/** This PC's state as set by hand, and how many launches there had been by then. */
	let setByHand = options.online?.some(isPc) ? { online: true, launches: 0 } : null;

	const pcOnline = () => {
		if (setByHand?.online) return true;
		const launched = goodLaunches()[setByHand?.launches ?? 0];
		return Boolean(launched) && pcAfter !== null && Date.now() - launched.at >= pcAfter;
	};
	const isOnline = (id: string | undefined) => (id === THIS_PC.id ? pcOnline() : online.has(id ?? ""));
	const onlineDevices = () =>
		[...(pcOnline() ? [THIS_PC] : []), ...online.values()].map((d) => ({
			...d,
			is_active: d.id === active,
			is_private_session: false,
			is_restricted: false,
			volume_percent: 50,
			supports_volume: true,
		}));

	let closed = false;
	page.once("close", () => (closed = true));
	const delay = (ms: number) =>
		new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, ms);
			page.once("close", () => {
				clearTimeout(timer);
				resolve();
			});
		});

	await page.route(
		(url) => url.hostname === "api.spotify.com" && url.pathname.startsWith("/v1/me/player"),
		async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			const path = url.pathname.replace(/^\/v1/, "");
			const method = req.method();
			const body: unknown = req.postData() ? req.postDataJSON() : null;
			const params = Object.fromEntries(url.searchParams);
			const entry: ConnectRequest = { at: Date.now(), method, path, params, body, status: "mock" };
			requests.push(entry);
			if (active && !isOnline(active)) active = null;
			const answer = async (status: number, send: () => Promise<void>) => {
				entry.status = status;
				if (closed) return;
				// The page can close while a delayed answer is on its way.
				await send().catch(() => undefined);
			};
			const refuse = (message: string, reason?: string) =>
				answer(404, () => webApiError(route, 404, message, { reason }));

			if (method === "GET") {
				if (path === "/me/player/devices") {
					if (slowLeft > 0 && goodLaunches().length > 0) {
						slowLeft -= 1;
						await delay(options.slowDevicesAfterLaunch!.ms);
					}
					return answer(200, () => json(route, { devices: onlineDevices() }));
				}
				if (path === "/me/player" && !active) return answer(204, () => empty(route));
				return route.fallback();
			}
			const target =
				path === "/me/player" && method === "PUT"
					? ((body as { device_ids?: string[] } | null)?.device_ids?.[0] ?? "")
					: url.searchParams.get("device_id");
			if (target !== null) {
				if (!isOnline(target)) return refuse("Device not found");
				active = target;
			}
			if (!active) return refuse("Player command failed: No active device found", "NO_ACTIVE_DEVICE");
			return route.fallback();
		},
	);

	return {
		requests,
		transfers: () =>
			requests
				.filter((r) => r.method === "PUT" && r.path === "/me/player")
				.map((r) => r.body as { device_ids: string[]; play?: boolean }),
		plays: () => requests.filter((r) => r.method === "PUT" && r.path === "/me/player/play"),
		setOnline: (device, on) => {
			if (isPc(device)) setByHand = { online: on, launches: goodLaunches().length };
			else if (on) online.set(device.id, device);
			else online.delete(device.id);
			if (!on && active === device.id) active = null;
		},
	};
}
