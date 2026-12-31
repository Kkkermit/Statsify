import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { useDocumentTitle } from "../../lib/hooks";

/** Its contents are a container, so grids follow the room the sidebars leave (`@2xl:`), not the window. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
	useDocumentTitle(title);
	return (
		<div className="mx-auto w-full max-w-[96rem] animate-rise px-4 pt-6 pb-16 sm:px-6 lg:px-10 lg:pt-8">
			<div className="@container">{children}</div>
		</div>
	);
}

export function PageHeader({
	title,
	eyebrow,
	description,
	actions,
	children,
}: {
	title: ReactNode;
	eyebrow?: ReactNode;
	description?: ReactNode;
	actions?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<header className="mb-8 flex flex-col gap-5 lg:mb-10">
			<div className="flex flex-col gap-4 sm:@md:flex-row sm:@md:items-end sm:@md:justify-between">
				{/* The words wrap before the actions do: left to share the room, two buttons would stack beside a long line. */}
				<div className="min-w-0 sm:@md:grow sm:@md:basis-72">
					{eyebrow ? <p className="eyebrow mb-2">{eyebrow}</p> : null}
					<h1 tabIndex={-1} data-page-heading className="text-3xl font-extrabold tracking-tight text-balance outline-none sm:text-4xl @3xl:text-5xl">
						{title}
					</h1>
					{description ? <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted">{description}</p> : null}
				</div>
				{actions ? <div className="flex flex-wrap items-center gap-2 sm:@md:justify-end">{actions}</div> : null}
			</div>
			{children}
		</header>
	);
}

type SectionLink = { to: string; label: string };

const isSectionLink = (action: unknown): action is SectionLink =>
	typeof action === "object" && action !== null && "to" in action && "label" in action;

export function Section({
	title,
	description,
	action,
	children,
	className,
	id,
}: {
	title: ReactNode;
	description?: ReactNode;
	/** A "See all" link, or any control. */
	action?: SectionLink | ReactNode;
	children: ReactNode;
	className?: string;
	id?: string;
}) {
	const headingId = id ? `${id}-heading` : undefined;
	return (
		<section aria-labelledby={headingId} className={cn("mt-10 first:mt-0 lg:mt-12", className)}>
			{/* The action wraps under a title and description that don't fit beside it on one line. The link's
			    padding only widens its target: wrapped, its text starts where the title does. */}
			<div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
				<div className="min-w-0 flex-auto">
					<h2 id={headingId} className="text-xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">
						{title}
					</h2>
					{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
				</div>
				{isSectionLink(action) ? (
					<Link
						to={action.to}
						className="group -ml-3 inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:text-fg"
					>
						{action.label}
						<ChevronRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
					</Link>
				) : (
					action
				)}
			</div>
			{children}
		</section>
	);
}
