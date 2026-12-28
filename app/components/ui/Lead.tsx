import { ChevronRight } from "lucide-react";
import { Link } from "react-router";

/** Where a card of figures leads: a page, or something opened over this one. */
export interface Lead {
	to?: string;
	onSelect?: () => void;
	/** What's there, said after the words pressed: "2 h 10 min: what you played that day". */
	hint: string;
}

/**
 * The words of a card that leads somewhere; pressing anywhere on the card presses them. The card
 * is `relative`, and shows a `LeadMark` so that it can be told from one that only shows a figure.
 */
export function LeadText({ lead: { to, onSelect, hint }, children }: { lead: Lead; children: string }) {
	const props = {
		"aria-label": `${children}: ${hint}`,
		className: "text-left after:absolute after:inset-0 after:rounded-[var(--radius-card)] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent-text",
	};
	return to ? (
		<Link to={to} {...props}>
			{children}
		</Link>
	) : (
		<button type="button" onClick={onSelect} {...props}>
			{children}
		</button>
	);
}

export const LeadMark = () => <ChevronRight aria-hidden className="mb-0.5 inline size-3.5 text-subtle" />;
