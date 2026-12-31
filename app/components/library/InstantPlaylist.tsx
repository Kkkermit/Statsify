import { ListPlus, Play } from "lucide-react";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { create } from "zustand";
import { errorMessage } from "../../lib/errors";
import { pluralize } from "../../lib/format";
import { toast } from "../../lib/notify";
import { usePlayer } from "../../player/store";
import { currentSession, PLAYLIST_SCOPE } from "../../spotify/auth";
import { askConsent, ensureScopes, isMissingScope } from "../../spotify/consent";
import * as api from "../../spotify/endpoints";
import { queryClient } from "../../spotify/queries";
import { PlayButton } from "../player/PlayButton";
import { Button } from "../ui/Button";
import { songLinks } from "./songLinks";

/**
 * Outlives the page that started a save, so that pressing Save again on coming back doesn't make the same playlist
 * twice unasked.
 */
const useSaves = create<Record<string, "saving" | "saved" | undefined>>(() => ({}));

/** Saves at most 100 songs, as links, as a private playlist. `title` is for screen readers; `short`: the button says only Save. */
export function SaveToSpotify({ title, playlistName, description, tracks, short = false }: { title: string; playlistName: string; description: string; tracks: string[]; short?: boolean }) {
	const navigate = useNavigate();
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
		// The songs come from this session's history: another account signed in meanwhile must not get the playlist.
		const session = currentSession();
		const stale = () => currentSession() !== session;
		try {
			const me = await api.getMe();
			if (stale()) return;
			created = await api.createPlaylist(playlistName, description, me.id);
			if (stale()) return;
			await api.addPlaylistItems(created.id, tracks);
			if (stale()) return;
			useSaves.setState({ [key]: "saved" });
			const { id, name } = created;
			toast(`Saved “${name}” to your Spotify`, { tone: "success", description: `${pluralize(tracks.length, "song")}, private`, action: { label: "Open", run: () => navigate(`/playlist/${id}`) } });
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
		<Button
			size="sm"
			variant="ghost"
			icon={<ListPlus aria-hidden className="size-4" />}
			disabled={tracks.length === 0}
			// Not `disabled` while saving, which would take focus off the button.
			aria-disabled={saving || undefined}
			aria-busy={saving || undefined}
			className="aria-disabled:cursor-wait aria-disabled:opacity-50"
			data-tip={`Save as a private playlist, “${playlistName}”`}
			onClick={() => void save()}
		>
			{saving ? "Saving…" : short ? "Save" : "Save to Spotify"}
			<span className="sr-only">
				{short && !saving ? " to Spotify" : null}: {title.toLowerCase()}
			</span>
		</Button>
	);
}

/** A list from the stats, to play or to save as a playlist. `title` names it in buttons and messages. */
export function InstantPlaylist({ title, playlistName, uris }: { title: string; playlistName: string; uris: (string | null)[] }) {
	const playUris = usePlayer((s) => s.playUris);
	const tracks = useMemo(() => songLinks(uris), [uris]);
	const none = tracks.length === 0;

	return (
		<div role="group" aria-label={`${title} as a playlist`} className="flex flex-wrap gap-1.5">
			<PlayButton
				size="sm"
				variant="outline"
				icon={<Play aria-hidden className="size-3.5 fill-current" />}
				disabled={none}
				data-tip={none ? "None of these songs can be played (no Spotify link)" : `Play ${pluralize(tracks.length, "song")} now`}
				onPlay={() => void playUris(tracks, title.toLowerCase())}
			>
				Play<span className="sr-only">: {title.toLowerCase()}</span>
			</PlayButton>
			<SaveToSpotify title={title} playlistName={playlistName} description="Made with Statsify from your listening history." tracks={tracks} />
		</div>
	);
}
