import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A control's icon: while its press is `working`, a turning ring of the same size. */
export function PressIcon({ working, children }: { working: boolean; children: ReactNode }) {
	return (
		// Out of the pointer's way: an icon that changes under it counts as a new hover, and the tooltip comes back.
		<span aria-hidden className="pointer-events-none relative grid">
			<span className={cn("grid", working && "invisible")}>{children}</span>
			{working ? <LoaderCircle className="absolute inset-0 size-full animate-spin" /> : null}
		</span>
	);
}
