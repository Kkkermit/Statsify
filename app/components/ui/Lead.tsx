import { ChevronRight } from "lucide-react";
import { Link } from "react-router";

/** Where a card of figures leads: a page, or something opened over this one. */
export interface Lead {
	to?: string;
	onSelect?: () => void;
	/** What's there, said after the words pressed ("2 h 10 min: what you played that day"). */
	hint: string;
}

/**
 * The words of a `relative` card that leads somewhere: pressing anywhere on the card presses them. `className`
 * cuts them short: a button is one box to the text around it, whose own ellipsis or clamp can't reach inside.
 */
export function LeadText({ lead: { to, onSelect, hint }, className, children }: { lead: Lead; className?: string; children: string }) {
	const props = {
		"aria-label": `${children}: ${hint}`,
		// `align-top`: on the baseline, a button cut short leaves room under it that a link doesn't.
		className: "max-w-full align-top text-left after:absolute after:inset-0 after:rounded-[var(--radius-card)] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent-text",
	};
	const words = <span className={className}>{children}</span>;
	return to ? (
		<Link to={to} {...props}>
			{words}
		</Link>
	) : (
		<button type="button" onClick={onSelect} {...props}>
			{words}
		</button>
	);
}

export const LeadMark = () => <ChevronRight aria-hidden className="mb-0.5 inline size-3.5 text-subtle" />;
