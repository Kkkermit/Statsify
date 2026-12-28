import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button, ButtonLink } from "../ui/Button";

interface ImportPromptProps {
	icon: ReactNode;
	buttonIcon?: ReactNode;
	className?: string;
	/** Adds "Not now", where the card would come back every day. */
	onDecline?: () => void;
	children: ReactNode;
}

/** What an imported history adds here, with a link to the import page. */
export function ImportPrompt({ icon, buttonIcon, className, onDecline, children }: ImportPromptProps) {
	return (
		<div className={cn("card @container p-5", className)}>
			{/* By the card's own width, which in a half-width widget is far less than the window's. */}
			<div className="flex flex-col items-start gap-4 @lg:flex-row @lg:items-center">
				<span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text [&_svg]:size-5">
					{icon}
				</span>
				<p className="flex-1 text-sm leading-relaxed text-muted">{children}</p>
				<div className="flex flex-wrap gap-2">
					<ButtonLink to="/import" size="sm" icon={buttonIcon}>
						Import history
					</ButtonLink>
					{onDecline ? (
						<Button variant="ghost" size="sm" onClick={onDecline}>
							Not now
						</Button>
					) : null}
				</div>
			</div>
		</div>
	);
}
