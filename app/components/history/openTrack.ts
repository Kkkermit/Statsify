import { useHistory } from "../../history/store";
import { toast } from "../../lib/notify";
import { couldNotOpen } from "../../lib/onDemand";
import { openEntity } from "./sheetStore";

/** Opens a Spotify song's details from the listening history, or says it hasn't been played yet. */
export function openTrackStats(track: { uri: string | null; name: string; artists: { name: string }[] }): void {
	// Fetched here, as start-up would otherwise carry the analytics.
	import("../../analytics/entities").then(
		({ findTrack }) => {
			const ds = useHistory.getState().dataset;
			const ref = ds ? findTrack(ds, track.uri || null, track.name, track.artists[0]?.name) : null;
			if (ref) openEntity({ ref });
			else
				toast("Not in your listening history yet", {
					description: "Plays are saved while the app runs, or import your Spotify history to see everything.",
				});
		},
		() => couldNotOpen("the details", () => openTrackStats(track)),
	);
}
