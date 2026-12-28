import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Up to three cards, as many side by side as fit, the last one filling its row. */
export function CardRow({ children }: { children: ReactNode[] }) {
	const count = children.filter(Boolean).length;
	if (!count) return null;
	return (
		<div
			className={cn(
				"grid grid-cols-1 gap-6",
				count > 1 && "@2xl:grid-cols-2",
				count > 2 && "@6xl:grid-cols-3 @2xl:[&>:last-child]:col-span-2 @6xl:[&>:last-child]:col-span-1",
			)}
		>
			{children}
		</div>
	);
}
