import { Podcast } from "lucide-react";
import { ButtonLink } from "../ui/Button";
import { EmptyState } from "../ui/Feedback";

/**
 * For a history of podcasts and audiobooks with no songs yet. They're kept apart from music, so
 * the song pages have nothing to count, but "import your history" would be the wrong advice.
 */
export function OnlyPodcasts() {
	return (
		<EmptyState
			icon={<Podcast />}
			title="No songs in your history yet"
			className="card"
			action={<ButtonLink to="/insights">See your podcasts and audiobooks</ButtonLink>}
		>
			Your history so far is podcasts and audiobooks, which Insights shows apart from your music. Songs you play are
			saved as you go.
		</EmptyState>
	);
}
