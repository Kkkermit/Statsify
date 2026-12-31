import { useEffect } from "react";
import { useLocation } from "react-router";
import { useHistory } from "../../history/store";
import { useSyncStatus } from "../../history/sync";
import { clearDevlog, devlog, log, type LogEntry } from "../../lib/devlog";
import { formatNumber, pluralize } from "../../lib/format";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { useAuth } from "../../spotify/auth";

const show = (key: string, value: unknown): string => {
	if (key === "clientId") return value ? "(set)" : "(empty)";
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
};

/** What outlasts the session it is from: why it ended, and nothing of what the account holds. */
const LASTING = new Set(["app", "network", "performance", "session", "spotify sign-in", "storage"]);
const outlastsSession = (e: LogEntry) => LASTING.has(e.source);

let shown = false;

/** Records pages, playback, sessions, settings and history changes in the developer log. */
export function useDevlogWatchers(): void {
	const location = useLocation();
	useEffect(() => {
		devlog.nav(`${location.pathname}${location.search}`);
		if (!shown) log({ kind: "event", source: "performance", message: "First page on screen, counted from the start", ms: Math.round(performance.now()) });
		shown = true;
	}, [location.pathname, location.search]);

	useEffect(() => {
		const unsubs = [
			usePlayer.subscribe((s, p) => {
				if (s.issue !== p.issue && s.issue) devlog.warn("player", `Problem: ${s.issue}`);
				if (s.launching !== p.launching) devlog.event("player", s.launching ? "Starting Spotify in the background" : "Background start finished");
				const now = s.state?.item;
				if (now && now.uri !== p.state?.item?.uri) devlog.event("player", `Now playing: ${now.name} · ${now.artists[0]?.name ?? ""}`, { uri: now.uri, device: s.state?.device?.type, progressMs: s.state?.progressMs, context: s.state?.context?.uri });
				if (s.state && p.state && s.state.isPlaying !== p.state.isPlaying) devlog.event("player", s.state.isPlaying ? "Playing" : "Paused");
				const device = s.state?.device;
				if (device && device.id !== p.state?.device?.id) devlog.event("player", `Device: ${device.type}`);
				if (p.state && !s.state && p.loaded) devlog.event("player", "Nothing playing (no active device)");
			}),
			useAuth.subscribe((s, p) => {
				if (s.error && s.error !== p.error) devlog.error("session", s.error);
				if (s.signingIn !== p.signingIn) devlog.event("session", s.signingIn ? "Waiting for the browser to sign in" : "No longer waiting for the browser");
				if (s.status === p.status && s.session === p.session) return;
				// The log holds the account's data, which whoever uses this device next mustn't be able to read.
				if (p.status === "signed-in" && (s.status === "signed-out" || s.status === "demo" || (s.status === "signed-in" && s.session !== p.session && !p.signingIn))) {
					clearDevlog(outlastsSession);
					devlog.event("session", `${p.status} → ${s.status} (earlier entries cleared: they held that account's data)`);
				} else devlog.event("session", `${p.status} → ${s.status}`);
			}),
			useSyncStatus.subscribe((s, p) => {
				if (s.error && s.error !== p.error) devlog.warn("history", s.saveFailed ? "New plays couldn't be saved" : "New plays couldn't be fetched", s.error);
				else if (s.lastSync && s.lastSync !== p.lastSync) devlog.event("history", "Checked for new plays");
			}),
			useSettings.subscribe((s, p) => {
				const changes = (Object.keys(s) as (keyof typeof s)[]).filter((k) => typeof s[k] !== "function" && s[k] !== p[k]);
				for (const k of changes) settingsLog.change(k, p[k], s[k]);
			}),
			useHistory.subscribe((s, p) => {
				if (s.status !== p.status) devlog.event("history", `Listening history ${s.status}`);
				const before = p.dataset?.ts.length ?? 0;
				const after = s.dataset?.ts.length ?? 0;
				// The first load reads what's on disk; later changes are new or removed plays.
				if (s.dataset && !p.dataset) devlog.event("history", `Loaded ${formatNumber(after)} saved plays`);
				else if (s.dataset && after !== before) devlog.event("history", `${after > before ? "Saved" : "Removed"} ${pluralize(Math.abs(after - before), "play")} (${formatNumber(after)} in all)`);
				if (s.storageError && s.storageError !== p.storageError) devlog.error("history", `Couldn't open the history database: ${s.storageError}`);
			}),
		];
		return () => {
			unsubs.forEach((u) => u());
			settingsLog.flush();
		};
	}, []);
}

/** Dragging a slider changes a setting many times a second: a burst on one setting is one entry, once it settles. */
const settingsLog = (() => {
	const SETTLE_MS = 600;
	const pending = new Map<string, { from: unknown; to: unknown; timer: number }>();
	const write = (key: string) => {
		const p = pending.get(key);
		if (!p) return;
		pending.delete(key);
		window.clearTimeout(p.timer);
		if (p.from !== p.to) devlog.event("settings", `${key}: ${show(key, p.from)} → ${show(key, p.to)}`);
	};
	return {
		change(key: string, from: unknown, to: unknown) {
			const p = pending.get(key);
			if (p) window.clearTimeout(p.timer);
			pending.set(key, { from: p ? p.from : from, to, timer: window.setTimeout(() => write(key), SETTLE_MS) });
		},
		flush() {
			[...pending.keys()].forEach(write);
		},
	};
})();
