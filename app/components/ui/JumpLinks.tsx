import { useRef } from "react";
import { Link, useLocation } from "react-router";
import { useScrollMore } from "../../lib/hooks";

/** One line of links to the parts of a long page, which finds them with `useLanding` (lib/landing.ts). */
export function JumpLinks({ links, className = "" }: { links: { id: string; title: string }[]; className?: string }) {
	const { search } = useLocation();
	const ref = useRef<HTMLElement>(null);
	useScrollMore(ref, links.map((l) => l.id).join());
	return (
		<div className={className}>
			<nav
				ref={ref}
				aria-label="On this page"
				className="-m-1 flex scroll-px-1 items-center gap-2 overflow-x-auto p-1 [scrollbar-width:none]"
			>
				<span aria-hidden className="shrink-0 text-sm text-muted">
					Jump to
				</span>
				{links.map(({ id, title }) => (
					<Link
						key={id}
						to={{ search, hash: id }}
						className="inline-flex h-9 shrink-0 items-center rounded-full border border-line-strong px-3.5 text-sm font-semibold text-muted transition-colors hover:border-fg hover:text-fg"
					>
						{title}
					</Link>
				))}
			</nav>
		</div>
	);
}
