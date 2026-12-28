import { useMemo } from "react";
import { artistNotes, type GroupId } from "../../accountData/insights";
import { useKeptData } from "../../accountData/store";
import { formatNumber } from "../../lib/format";

const GROUP: Record<GroupId, string> = {
	super: "Spotify counts you among their super listeners.",
	moderate: "Spotify counts you among their moderate listeners.",
	light: "Spotify counts you among their light listeners.",
	previous: "Spotify counts you among those who used to listen to them.",
};

/** One line on an artist from what was kept of a Spotify export: the listeners Spotify counts the user among, and their searches. */
export default function ArtistNote({ name, uri }: { name: string; uri: string }) {
	const parts = useKeptData().data?.parts;
	const { group, searches } = useMemo(() => artistNotes(parts ?? {}, { name, uri }), [parts, name, uri]);
	const words = [
		group ? GROUP[group] : null,
		// Once says nothing.
		searches > 1 ? `You've searched for them ${formatNumber(searches)} times on Spotify.` : null,
	].filter(Boolean);
	return words.length ? <p className="mt-4 text-sm text-muted">{words.join(" ")}</p> : null;
}
