import { ListPlus, Play } from "lucide-react";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { create } from "zustand";
import { errorMessage } from "../../lib/errors";
import { toast } from "../../lib/notify";
import { usePlayer } from "../../player/store";
import { currentSession, PLAYLIST_SCOPE } from "../../spotify/auth";
import { askConsent, ensureScopes, isMissingScope } from "../../spotify/consent";
import * as api from "../../spotify/endpoints";
import { queryClient } from "../../spotify/queries";
import { Button } from "../ui/Button";

/** As many songs as Spotify plays at once, so a saved list matches a played one. */
const INSTANT_PLAYLIST_MAX = 100;

const isTrackUri = (uri: string | null | undefined): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]+$/.test(uri);

/**
 * Lists saved, or being saved, since Statsify opened: a save outlives the page that started it, and
 * pressing Save again, there or on coming back, mustn't make the same playlist twice unasked.
 */
const useSaves = create<Record<string, "saving" | "saved" | undefined>>(() => ({}));

/**
 * Turn a list from your stats into music: play it now, or save it as a private playlist in your
 * Spotify account. `title` names the list in buttons and messages; `playlistName` is what the
 * saved playlist is called.
 */
export function InstantPlaylist({ title, playlistName, uris }: { title: string; playlistName: string; uris: (string | null)[] }) {
	const playUris = usePlayer((s) => s.playUris);
	const navigate = useNavigate();
	// Unique, playable songs only (history can hold the same song twice, or none with a link).
	const tracks = useMemo(() => [...new Set(uris.filter(isTrackUri))].slice(0, INSTANT_PLAYLIST_MAX), [uris]);
	const none = tracks.length === 0;
	const key = `${currentSession()}\n${playlistName}\n${tracks.join(" ")}`;
	const saving = useSaves((s) => s[key]) === "saving";

	const save = async (again = false) => {
		const state = useSaves.getState()[key];
		if (state === "saving") return;
		if (state === "saved" && !again) {
			toast(`“${playlistName}” is already saved`, {
				description: "Your Spotify library has a playlist of these songs.",
				action: { label: "Save again", run: () => void save(true) },
			});
			return;
		}
		if (!ensureScopes([PLAYLIST_SCOPE], "playlists")) return;
		useSaves.setState({ [key]: "saving" });
		let created: { id: string; name: string } | null = null;
		// The songs come from this session's history: if another account signs in meanwhile (in
		// another tab), stop rather than make the playlist in that account.
		const session = currentSession();
		const stale = () => currentSession() !== session;
		try {
			const me = await api.getMe();
			if (stale()) return;
			created = await api.createPlaylist(playlistName, "Made with Statsify from your listening history.", me.id);
			if (stale()) return;
			await api.addPlaylistItems(created.id, tracks);
			if (stale()) return;
			useSaves.setState({ [key]: "saved" });
			const { id, name } = created;
			toast(`Saved “${name}” to your Spotify`, { tone: "success", description: `${tracks.length} ${tracks.length === 1 ? "song" : "songs"}, private`, action: { label: "Open", run: () => navigate(`/playlist/${id}`) } });
		} catch (err) {
			if (stale()) return;
			if (isMissingScope(err)) askConsent("playlists");
			else {
				const { title: problem, detail } = errorMessage(err);
				const made = created;
				toast(made ? `“${made.name}” was created, but its songs couldn't all be added` : "Couldn't save the playlist", {
					description: `${problem}. ${detail}`,
					tone: "error",
					action: made ? { label: "Open", run: () => navigate(`/playlist/${made.id}`) } : undefined,
				});
			}
		} finally {
			if (useSaves.getState()[key] === "saving") useSaves.setState({ [key]: state });
			if (created && !stale()) void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === "playlists" });
		}
	};

	return (
		<div role="group" aria-label={`${title} as a playlist`} className="flex flex-wrap gap-1.5">
			<Button
				size="sm"
				variant="outline"
				icon={<Play aria-hidden className="size-3.5 fill-current" />}
				disabled={none}
				data-tip={none ? "None of these songs can be played (no Spotify link)" : `Play ${tracks.length} ${tracks.length === 1 ? "song" : "songs"} now`}
				onClick={() => void playUris(tracks, title.toLowerCase())}
			>
				Play<span className="sr-only"> {title.toLowerCase()}</span>
			</Button>
			<Button
				size="sm"
				variant="ghost"
				icon={<ListPlus aria-hidden className="size-4" />}
				disabled={none}
				// Not `disabled` while saving: that would throw keyboard focus off the button.
				aria-disabled={saving || undefined}
				aria-busy={saving || undefined}
				className="aria-disabled:cursor-wait aria-disabled:opacity-50"
				data-tip={`Save as a private playlist, “${playlistName}”`}
				onClick={() => void save()}
			>
				{saving ? "Saving…" : "Save to Spotify"}
				<span className="sr-only">: {title.toLowerCase()}</span>
			</Button>
		</div>
	);
}
