import { useMemo } from "react";
import { artistNotes, type GroupId } from "../../accountData/insights";
import { useKeptData } from "../../accountData/store";
import { formatNumber } from "../../lib/format";

const GROUP: Record<GroupId, string> = {
	super: "their super listeners",
	moderate: "their moderate listeners",
	light: "their light listeners",
	previous: "those who used to listen to them",
};

/** One line on an artist from what was kept of a Spotify export: the listeners it counts the user among, and their searches. */
export default function ArtistNote({ name, uri }: { name: string; uri: string }) {
	const parts = useKeptData().data?.parts;
	const { group, searches } = useMemo(() => artistNotes(parts ?? {}, { name, uri }), [parts, name, uri]);
	const words = [
		// As of the export: Spotify sorts listeners afresh every month.
		group ? `Your Spotify export counts you among ${GROUP[group]}.` : null,
		// Once says nothing.
		searches > 1 ? `You've searched for them ${formatNumber(searches)} times on Spotify.` : null,
	].filter(Boolean);
	return words.length ? <p className="mt-4 text-sm text-muted">{words.join(" ")}</p> : null;
}
