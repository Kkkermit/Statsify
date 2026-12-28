/** Matching requests to Spotify, and answers the page may read, as Spotify's are (CORS). */
import type { Route } from "@playwright/test";

const CORS = { "access-control-allow-origin": "*" };

/** Requests to one path of the Web API, whatever their query. */
export const apiPath = (path: string) => (url: URL) =>
	url.hostname === "api.spotify.com" && url.pathname === `/v1${path}`;

export function json(route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) {
	return route.fulfill({
		status,
		contentType: "application/json",
		headers: { ...CORS, ...headers },
		body: JSON.stringify(body),
	});
}

export function html(route: Route, body: string) {
	return route.fulfill({ contentType: "text/html", headers: CORS, body });
}

export function empty(route: Route, status = 204) {
	return route.fulfill({ status, headers: CORS });
}

/** An error as the Web API words it. */
export function webApiError(
	route: Route,
	status: number,
	message: string,
	{ reason, headers }: { reason?: string; headers?: Record<string, string> } = {},
) {
	return json(route, { error: { status, message, reason } }, status, headers);
}

/** A cover of one colour. */
export function flatCover(route: Route, fill: string) {
	return route.fulfill({
		contentType: "image/svg+xml",
		headers: CORS,
		body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${fill}"/></svg>`,
	});
}
