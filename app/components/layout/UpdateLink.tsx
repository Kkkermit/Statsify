import { ArrowDownToLine } from "lucide-react";
import { useLocation } from "react-router";
import { useUpdateOffer } from "../../updates/offer";
import { ButtonLink } from "../ui/Button";

/** Leads to the new version while there is one to install, on every page but its own. */
export function UpdateLink() {
	const version = useUpdateOffer((s) => s.version);
	const { pathname } = useLocation();
	if (!version || pathname === "/updates") return null;
	return (
		<ButtonLink to="/updates" size="sm" icon={<ArrowDownToLine aria-hidden className="size-4" />} className="shrink-0">
			<span>
				Update<span className="max-sm:sr-only"> to {version}</span>
			</span>
		</ButtonLink>
	);
}
