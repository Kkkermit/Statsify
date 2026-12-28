import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/Button";

/**
 * A long list (its `li`s) a part at a time: a row looks its cover up once it shows. "Show more"
 * goes with the last rows, so focus goes on to the first of the new ones.
 */
export function MoreRows({
	count,
	first,
	step = 20,
	what,
	children,
}: {
	count: number;
	first: number;
	step?: number;
	/** What the rows are, for screen readers: "Show more songs". */
	what: string;
	children: (shown: number) => ReactNode;
}) {
	const [shown, setShown] = useState(first);
	const box = useRef<HTMLDivElement>(null);
	const added = useRef<number | null>(null);
	useLayoutEffect(() => {
		const row = added.current === null ? null : box.current?.querySelectorAll("li")[added.current];
		added.current = null;
		if (!row) return;
		const control = row.querySelector<HTMLElement>("a, button");
		if (!control) row.tabIndex = -1;
		(control ?? row).focus({ preventScroll: true });
	}, [shown]);
	return (
		<div ref={box}>
			{children(shown)}
			{count > shown ? (
				<Button
					size="sm"
					variant="ghost"
					className="mt-2 -ml-4"
					onClick={() => {
						added.current = shown;
						setShown(shown + step);
					}}
				>
					Show more<span className="sr-only"> {what}</span>
				</Button>
			) : null}
		</div>
	);
}
