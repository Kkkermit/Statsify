/**
 * Liking songs: Liked Songs in the user's Spotify library. The heart shows the change at once and
 * Spotify is told in the background; if Spotify refuses, the heart goes back to what Spotify
 * has and an error says why.
 */
import { errorMessage } from "../lib/errors";
import { toast } from "../lib/notify";
import { currentSession, LIBRARY_SCOPE } from "../spotify/auth";
import { askConsent, ensureScopes, isMissingScope } from "../spotify/consent";
import * as api from "../spotify/endpoints";
import { cacheAccount, likedKey, queryClient, restartIfLoading, sessionScope, useIsLiked } from "../spotify/queries";
import type { SavedTrack, Track } from "../spotify/types";
import { updateList } from "./keptLists";

/** Songs only: podcast episodes are saved elsewhere ("Your Episodes"), and local files can't be. */
export const canLike = (track: Track | null | undefined): track is Track =>
	Boolean(track && track.kind === "track" && !track.isLocal && /^spotify:track:[A-Za-z0-9]+$/.test(track.uri));

/**
 * One song's pending change. Clicks only move `desired`; a single loop per song sends requests
 * until Spotify has it, one at a time, so a quick like-unlike-like can't arrive out of order.
 */
interface Sync {
	session: number;
	scope: ReturnType<typeof sessionScope>;
	track: Track;
	desired: boolean;
	/** What Spotify has, as far as we know (null: never checked). */
	confirmed: boolean | null;
	running: boolean;
}

const syncs = new Map<string, Sync>();

/** Show `liked` for the song now: drop a check still in flight, which would answer for the old state. */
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

/**
 * The Library's Liked Songs list follows without downloading it all again: in memory if loaded,
 * and the copy kept on this device, which then still matches Spotify's newest songs and count.
 */
function updateLikedList(sync: Sync, liked: boolean) {
	const { track } = sync;
	const entry = { addedAt: new Date().toISOString(), track };
	const key = [sync.scope, "saved-tracks"];
	// As old as it was: an artist's page may have put the kept copy here, for the Library to check.
	const updatedAt = queryClient.getQueryState(key)?.dataUpdatedAt;
	queryClient.setQueryData<{ items: SavedTrack[]; total: number | null }>(key, (old) => old && withLike(old, track, liked, entry), { updatedAt });
	const account = cacheAccount(sync.scope);
	if (account) void updateList(account, "liked", (kept) => withLike(kept, track, liked, entry));
	// After the kept copy's change is queued: the check started again reads it, not the old one.
	restartIfLoading(key);
}

async function run(sync: Sync): Promise<void> {
	const { uri, name } = sync.track;
	const stale = () => currentSession() !== sync.session;
	sync.running = true;
	let sent = false;
	/** The change being sent: a refusal is reported in its words, whatever was clicked since. */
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

/** Save the song to Liked Songs (`liked`) or remove it. Asks to sign in again if the permission is missing. */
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

/**
 * A song's place in Liked Songs. With `wanted` false nothing is asked of Spotify (a closed menu);
 * once wanted, the answer is checked once and cached for every view of that song.
 */
export function useLiked(track: Track | null | undefined, wanted = true) {
	const likable = canLike(track);
	const query = useIsLiked(likable && wanted ? track.uri : null);
	const liked = likable && wanted ? query.data : undefined;
	return {
		likable,
		/** Undefined while unknown (not checked yet, or the check failed). */
		liked,
		checking: likable && wanted && query.isPending && query.fetchStatus !== "idle",
		/** Unknown counts as not liked: saving is harmless if it already was. */
		toggle: () => {
			if (likable) setLiked(track, !liked);
		},
	};
}
