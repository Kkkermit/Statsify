import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { IconButton } from "./Button";
import { dialogOpened } from "./openDialogs";

/** A dialog's buttons, the main action last. They sit closer to a title alone than to other content. */
export function DialogActions({ children }: { children: ReactNode }) {
	return <div className="mt-6 flex flex-wrap justify-end gap-2 [*:first-child+&]:mt-2">{children}</div>;
}

/** A native <dialog>: focus trapping and the inert page behind it come from the browser. */
export function Dialog({
	open,
	onClose,
	title,
	description,
	children,
	className,
	header,
}: {
	open: boolean;
	onClose: () => void;
	title: string;
	description?: string;
	children: ReactNode;
	className?: string;
	/** Replaces the title row; something in it must have `id={titleId}`. */
	header?: (titleId: string) => ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	// The last press began on the backdrop.
	const pressedBackdrop = useRef(false);
	// Clicked since it opened.
	const clicked = useRef(false);
	const titleId = useId();
	const descriptionId = useId();
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		if (open && !el.open) {
			clicked.current = false;
			el.showModal();
			// React's autoFocus runs before the dialog opens, when nothing in it can take focus, and opening
			// focuses Close: a field that should have focus is marked instead.
			el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
		}
		if (!open && el.open) el.close();
	}, [open]);
	useEffect(() => (open && ref.current ? dialogOpened(ref.current) : undefined), [open]);

	return (
		<dialog
			ref={ref}
			// The browser reports a close a moment later: it mustn't close a dialog opened again meanwhile.
			onClose={() => {
				if (!ref.current?.open) onClose();
			}}
			// Left to the browser, Esc closes the dialog at once but tells the app a moment later, and Enter pressed
			// in between, on the control that opened it, would find it still open and do nothing.
			onCancel={(e) => {
				e.preventDefault();
				onClose();
			}}
			// The second click of the double-click that opened it must neither close it nor press what came up
			// under the pointer.
			onClickCapture={(e) => {
				if (e.detail > 1 && !clicked.current) {
					e.preventDefault();
					e.stopPropagation();
				}
				clicked.current = true;
			}}
			onPointerDown={(e) => {
				pressedBackdrop.current = e.target === ref.current;
			}}
			// Only when the press began on the backdrop too: selecting text by dragging past the box's edge also
			// ends in a click here, and mustn't throw away what was typed.
			onClick={(e) => {
				const outside = e.target === ref.current && pressedBackdrop.current;
				pressedBackdrop.current = false;
				if (outside) onClose();
			}}
			aria-labelledby={titleId}
			aria-describedby={description && !header ? descriptionId : undefined}
			className={cn(
				"m-auto w-[min(32rem,calc(100vw-2rem))] animate-pop rounded-2xl border border-line-strong bg-surface p-0 text-fg shadow-pop backdrop:animate-fade-in backdrop:bg-black/60 backdrop:backdrop-blur-sm",
				className,
			)}
		>
			{open ? (
				// DialogActions counts on the title row being the first child.
				<div className="relative p-6">
					<div className="mb-4 min-h-8 pr-12">
						{header ? (
							header(titleId)
						) : (
							<>
								<h2 id={titleId} className="text-xl font-bold [overflow-wrap:anywhere]">
									{title}
								</h2>
								{description ? <p id={descriptionId} className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{description}</p> : null}
							</>
						)}
						{/* As tall as the dialog's contents, so that Close stays in its corner while they scroll. */}
						<div className="pointer-events-none absolute inset-0 z-20 p-6">
							<IconButton label="Close" size="sm" onClick={onClose} aria-keyshortcuts="Escape" className="pointer-events-auto !sticky top-4 ml-auto !grid bg-surface">
								<X aria-hidden className="size-4" />
							</IconButton>
						</div>
					</div>
					{children}
				</div>
			) : null}
		</dialog>
	);
}
