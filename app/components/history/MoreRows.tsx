import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/Button";

/** A long list (its `li`s) a part at a time, since each row on show looks its cover up. */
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
	/** For screen readers: "Show more songs". */
	what: string;
	children: (shown: number) => ReactNode;
}) {
	const [shown, setShown] = useState(first);
	const box = useRef<HTMLDivElement>(null);
	/** The first of the rows just added: focus goes there, as "Show more" may go with the last rows. */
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
