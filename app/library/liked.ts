/** Liking songs. The heart changes at once, and goes back with an error if Spotify refuses. */
import { errorMessage } from "../lib/errors";
import { toast } from "../lib/notify";
import { currentSession, LIBRARY_SCOPE } from "../spotify/auth";
import { askConsent, ensureScopes, isMissingScope } from "../spotify/consent";
import * as api from "../spotify/endpoints";
import { cacheAccount, likedKey, queryClient, restartIfLoading, sessionScope, useIsLiked } from "../spotify/queries";
import type { SavedTrack, Track } from "../spotify/types";
import { updateList } from "./keptLists";

/** Songs only: Spotify saves podcast episodes elsewhere ("Your Episodes"), and local files not at all. */
export const canLike = (track: Track | null | undefined): track is Track =>
	Boolean(track && track.kind === "track" && !track.isLocal && /^spotify:track:[A-Za-z0-9]+$/.test(track.uri));

/**
 * One song's pending change. Clicks only set `desired`, and `run` sends one request at a time until
 * Spotify has it, so a quick like, unlike, like can't arrive out of order.
 */
interface Sync {
	session: number;
	scope: ReturnType<typeof sessionScope>;
	track: Track;
	desired: boolean;
	/** What Spotify has, or null when it was never asked. */
	confirmed: boolean | null;
	running: boolean;
}

const syncs = new Map<string, Sync>();

/** Shows `liked` at once, and drops a check in flight, which would answer for the old state. */
function show(sync: Sync, liked: boolean) {
	const key = likedKey(sync.scope, sync.track.uri);
	queryClient.setQueryData(key, liked);
	void queryClient.cancelQueries({ queryKey: key }).then(() => {
		if (currentSession() === sync.session) queryClient.setQueryData(key, sync.desired);
	});
}

/** `list` with the song first (liked) or without it, and its count to match. */
function withLike<L extends { items: { track: Track }[]; total: number | null }>(list: L, track: Track, liked: boolean, entry: L["items"][number]): L {
	const rest = list.items.filter((s) => s.track.uri !== track.uri);
	if (!liked && rest.length === list.items.length) return list;
	const items = liked ? [entry, ...rest] : rest;
	return { ...list, items, total: list.total === null ? null : Math.max(0, list.total + items.length - list.items.length) };
}

/** Changes the Liked Songs list in memory and in the copy kept on this device, rather than download it again. */
function updateLikedList(sync: Sync, liked: boolean) {
	const { track } = sync;
	const entry = { addedAt: new Date().toISOString(), track };
	const key = [sync.scope, "saved-tracks"];
	// No newer than it was: an artist's page may have put the kept copy here, for the Library to check.
	const updatedAt = queryClient.getQueryState(key)?.dataUpdatedAt;
	queryClient.setQueryData<{ items: SavedTrack[]; total: number | null }>(key, (old) => old && withLike(old, track, liked, entry), { updatedAt });
	const account = cacheAccount(sync.scope);
	if (account) void updateList(account, "liked", (kept) => withLike(kept, track, liked, entry));
	// Once the kept copy's change is queued, so the check that starts again reads it changed.
	restartIfLoading(key);
}

async function run(sync: Sync): Promise<void> {
	const { uri, name } = sync.track;
	const stale = () => currentSession() !== sync.session;
	sync.running = true;
	let sent = false;
	/** The change being sent, which a refusal is about whatever was clicked since. */
	let target = sync.desired;
	try {
		while (sync.desired !== sync.confirmed) {
			target = sync.desired;
			await (target ? api.saveToLibrary([uri]) : api.removeFromLibrary([uri]));
			if (stale()) return;
			sent = true;
			sync.confirmed = target;
			updateLikedList(sync, target);
		}
		if (sent)
			toast(sync.confirmed ? "Saved to Liked Songs" : "Removed from Liked Songs", {
				tone: "success",
				description: name,
			});
	} catch (err) {
		if (stale()) return;
		const key = likedKey(sync.scope, uri);
		if (sync.confirmed === null) void queryClient.resetQueries({ queryKey: key });
		else queryClient.setQueryData(key, sync.confirmed);
		if (isMissingScope(err)) askConsent("like");
		else {
			const { title, detail } = errorMessage(err);
			toast(target ? "Couldn't save to Liked Songs" : "Couldn't remove from Liked Songs", {
				tone: "error",
				description: `${name}: ${title}. ${detail}`,
			});
		}
	} finally {
		sync.running = false;
		if (syncs.get(uri) === sync) syncs.delete(uri);
	}
}

export function setLiked(track: Track, liked: boolean): void {
	if (!canLike(track) || !ensureScopes([LIBRARY_SCOPE], "like")) return;
	const scope = sessionScope();
	if (scope === "anon") return;
	const session = currentSession();
	let sync = syncs.get(track.uri);
	if (!sync || sync.session !== session) {
		const known = queryClient.getQueryData<boolean>(likedKey(scope, track.uri));
		sync = { session, scope, track, desired: liked, confirmed: known ?? null, running: false };
		syncs.set(track.uri, sync);
	}
	sync.desired = liked;
	show(sync, liked);
	if (!sync.running) void run(sync);
}

/** Whether a song is liked, and a way to change it. Not `wanted` (a closed menu), or not to `ask`, it sends no request. */
export function useLiked(track: Track | null | undefined, { wanted = true, ask = true } = {}) {
	const likable = canLike(track);
	const query = useIsLiked(likable && wanted ? track.uri : null, ask);
	const liked = likable && wanted ? query.data : undefined;
	return {
		likable,
		/** Undefined while unknown, or when the check failed. */
		liked,
		checking: likable && wanted && query.isPending && query.fetchStatus !== "idle",
		/** Unknown counts as not liked: saving a song twice is harmless. Of quick clicks, the second can come before `liked` follows the first. */
		toggle: () => {
			if (likable) setLiked(track, !queryClient.getQueryData<boolean>(likedKey(sessionScope(), track.uri)));
		},
	};
}
