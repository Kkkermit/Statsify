import { ExternalLink } from "lucide-react";
import { Link } from "react-router";
import { openExternal } from "../../lib/platform";
import type { Place } from "./places";

/** `missing`: there's nothing to see there without an export, so it leads to Import. */
export function PlaceChip({ place, missing, className }: { place: Place; missing?: boolean; className: string }) {
	const { to, url, name, icon: Icon } = place;
	const part = missing ? "needs an export" : place.in;
	const inside = (
		<>
			<Icon aria-hidden className="size-4 shrink-0 text-accent-text" />
			{/* Where it is gives way before its name does. */}
			<span className="truncate">{name}</span>
			{part ? <span className="shrink-[99] truncate font-normal text-muted">{part}</span> : null}
		</>
	);
	if (!url)
		return (
			<Link to={missing ? "/import" : to} className={className}>
				{inside}
			</Link>
		);
	return (
		<button type="button" onClick={() => void openExternal(url)} className={className}>
			{inside}
			<ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted" />
		</button>
	);
}
