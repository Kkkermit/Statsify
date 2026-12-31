/** The app and the device in words, for the System tab and the export: nothing secret, and no names of people or devices. */
import { useHistory } from "../../history/store";
import { storageInfo } from "../../history/storage";
import { getDevlog, isProblem } from "../../lib/devlog";
import { formatNumber, pluralize } from "../../lib/format";
import { appInfo, IS_DESKTOP } from "../../lib/platform";
import { redactText, redactUrl } from "../../lib/redact";
import { usePlayer } from "../../player/store";
import { DEFAULT_SETTINGS, useSettings } from "../../settings/store";
import { useAuth } from "../../spotify/auth";
import { howLong } from "./entries";

export type SystemInfo = Record<string, string>;

const megabytes = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`;

/** What has to be asked for, and hardly changes. */
export async function deviceInfo(): Promise<SystemInfo> {
	const [app, storage, estimate] = await Promise.all([
		appInfo(),
		storageInfo(),
		navigator.storage?.estimate?.().catch(() => null) ?? null,
	]);
	return {
		"App version": `${app?.version ?? __APP_VERSION__}${import.meta.env.DEV ? " (development)" : ""}`,
		Platform: IS_DESKTOP ? `Desktop app (${app?.os ?? "?"} ${app?.arch ?? ""})` : "Browser",
		"User agent": navigator.userAgent,
		Language: navigator.language,
		"Time zone": Intl.DateTimeFormat().resolvedOptions().timeZone,
		"Browser storage": estimate?.usage != null ? `${megabytes(estimate.usage)} used` : "n/a",
		"History database": storage
			? `${redactText(storage.path)} · ${pluralize(storage.plays, "play")} · ${Math.round(storage.bytes / 1024)} KB`
			: IS_DESKTOP
				? "unavailable"
				: "browser storage",
	};
}

/** The settings that aren't as they come. */
function changedSettings(): string {
	const settings = useSettings.getState();
	const changed = (Object.keys(DEFAULT_SETTINGS) as (keyof typeof DEFAULT_SETTINGS)[])
		.filter((key) => key !== "clientId" && JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]))
		.map((key) => `${key}: ${JSON.stringify(settings[key])}`);
	return changed.join(", ") || "all as they come";
}

function playerInfo(): string {
	const { state, loaded } = usePlayer.getState();
	if (!state) return loaded ? "nothing playing" : "not loaded";
	// The device's kind, not its name, which often holds its owner's ("Sam's iPhone").
	return `${state.isPlaying ? "playing" : "paused"} · ${state.item?.name ?? "nothing"} · ${state.device ? `on a ${state.device.type.toLowerCase()}` : "no device"}`;
}

function historyInfo(): string {
	const { dataset, status, storageError } = useHistory.getState();
	if (storageError) return `couldn't be opened: ${redactText(storageError)}`;
	if (!dataset) return status;
	const podcasts = dataset.podcasts ? ` · ${pluralize(dataset.podcasts.plays.length, "podcast play")}` : "";
	return `${status} · ${pluralize(dataset.ts.length, "play")} · ${dataset.sources.map((s) => s.kind).join(", ") || "no sources"}${podcasts}`;
}

/** What changes from one moment to the next. */
export function stateInfo(): SystemInfo {
	const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
	const { issue, launching } = usePlayer.getState();
	const entries = getDevlog();
	return {
		"Running for": howLong(performance.now()),
		Screen: `${screen.width}×${screen.height} @${devicePixelRatio}x, window ${innerWidth}×${innerHeight}`,
		Online: navigator.onLine ? "yes" : "no",
		"JS memory": memory ? megabytes(memory.usedJSHeapSize) : "n/a",
		Session: useAuth.getState().status,
		"Client ID": useSettings.getState().clientId ? "set" : "empty",
		"Listening history": historyInfo(),
		Player: `${playerInfo()}${launching ? " · starting Spotify" : ""}`,
		"Player problem": issue ?? "none",
		Route: redactUrl(`${location.pathname}${location.search}`),
		"Settings changed": changedSettings(),
		"Log entries": `${formatNumber(entries.length)}, ${formatNumber(entries.filter(isProblem).length)} of them problems`,
	};
}

export const infoText = (info: SystemInfo): string =>
	Object.entries(info)
		.map(([k, v]) => `${k}: ${v}`)
		.join("\n");
