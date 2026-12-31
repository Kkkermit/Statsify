import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnnouncer, useToasts } from "../../lib/notify";
import { cn } from "../../lib/cn";
import { useTopDialog } from "../ui/openDialogs";
import { Presence } from "../ui/Presence";

export function Toasts() {
	const toasts = useToasts((s) => s.toasts);
	const dismiss = useToasts((s) => s.dismiss);
	const hold = useToasts((s) => s.hold);
	// Under an open dialog the toasts would be inert: neither seen nor read out. They show inside it.
	const dialog = useTopDialog();
	// Moving into or out of a dialog draws the stack anew: toasts already showing don't come in again.
	const [last, setLast] = useState({ toasts, dialog, shown: [] as number[] });
	if (last.toasts !== toasts || last.dialog !== dialog) setLast({ toasts, dialog, shown: last.dialog === dialog ? last.shown : last.toasts.map((t) => t.id) });
	const stackRef = useRef<HTMLDivElement>(null);
	const focusInside = () => Boolean(stackRef.current?.contains(document.activeElement));
	// A toast removed under the pointer sends no pointerleave: let go, unless focus is still in one.
	useEffect(() => {
		hold(focusInside());
	}, [toasts.length, hold]);
	// Toasts cover the top bar's buttons. Esc clears them without moving focus, so a control under them can be seen
	// (WCAG 2.4.11), unless a menu or dialog takes it.
	useEffect(() => {
		if (!toasts.length) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return;
			if (focusInside()) document.getElementById("main")?.focus({ preventScroll: true });
			for (const t of useToasts.getState().toasts) dismiss(t.id);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [toasts.length, dismiss]);

	/** Focus goes to the next toast, or to what the toasts are over: a dialog, the full-screen player or the page. */
	const close = (id: number) => {
		if (stackRef.current?.querySelector(`[data-toast="${id}"]`)?.contains(document.activeElement)) {
			const next = toasts.find((x) => x.id !== id);
			const target = next ? stackRef.current.querySelector<HTMLElement>(`[data-toast="${next.id}"] button`) : null;
			const back = dialog ? dialog.querySelector<HTMLElement>("button, [href], input, select, textarea") : (document.querySelector<HTMLElement>('[role="dialog"].immersive') ?? document.getElementById("main"));
			(target ?? back)?.focus({ preventScroll: true });
		}
		dismiss(id);
	};

	const stack = (
		// The only live region: with one of its own inside it, a toast would be read out twice.
		<div
			ref={stackRef}
			aria-live="polite"
			data-toasts
			aria-relevant="additions"
			onPointerLeave={() => hold(focusInside())}
			onFocus={() => hold(true)}
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold(e.currentTarget.matches(":hover"));
			}}
			// A press the stack itself takes (below) leaves focus where closing the toast put it.
			onMouseDown={(e) => {
				if (e.target === e.currentTarget) e.preventDefault();
			}}
			// Over a dialog they rise from the bottom: at the top they'd cover its title and Close.
			// A toast on its way out lets presses through, so the stack takes them: the second click of a
			// double-click on Dismiss would press the top bar's button behind it.
			className={cn(
				"pointer-events-none fixed left-4 z-[80] flex flex-col items-center gap-2 has-[>[inert]]:pointer-events-auto sm:left-auto sm:items-end",
				dialog ? "right-4 bottom-4" : "top-4 right-[calc(var(--queue-w)+1rem+env(safe-area-inset-right))]",
			)}
		>
			<Presence items={toasts} keyOf={(t) => t.id}>
				{(t, leaving) => (
					<div
						data-toast={t.id}
						onPointerMove={() => hold(true)}
						className={cn(
							"pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-line-strong bg-surface-2 p-3.5 shadow-pop",
							"transition duration-200 leaving:scale-95 leaving:opacity-0",
							!last.shown.includes(t.id) && cn("starting:scale-97 starting:opacity-0", dialog ? "starting:translate-y-3" : "starting:-translate-y-3"),
						)}
						{...leaving}
					>
						{/* The icon and the close button are centred on the title's line (20 px high). */}
						<span aria-hidden className="shrink-0">
							{t.tone === "success" ? (
								<CircleCheck className="size-5 text-accent-text" />
							) : t.tone === "error" ? (
								<CircleAlert className="size-5 text-danger" />
							) : (
								<Info className="size-5 text-muted" />
							)}
						</span>
						{/* A name from Spotify can be one long word. */}
						<div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
							{/* A new key when it's said again: the live region reads out additions only. */}
							<div key={t.said ?? 0}>
								<p className="text-sm font-semibold text-fg">
									{t.tone === "error" ? <span className="sr-only">Error: </span> : null}
									{t.title}
								</p>
								{t.description ? <p className="mt-0.5 text-sm text-muted">{t.description}</p> : null}
							</div>
							{t.action ? (
								<button
									type="button"
									onClick={() => {
										t.action?.run();
										close(t.id);
									}}
									className="mt-1.5 inline-flex min-h-6 items-center text-sm font-bold text-accent-text hover:underline"
								>
									{t.action.label}
								</button>
							) : null}
						</div>
						<button type="button" aria-label="Dismiss notification" data-tip="Dismiss" aria-keyshortcuts={dialog ? undefined : "Escape"} onClick={() => close(t.id)} className="-my-1 -mr-1 grid size-7 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg">
							<X aria-hidden className="size-4" />
						</button>
					</div>
				)}
			</Presence>
		</div>
	);
	return dialog ? createPortal(stack, dialog) : stack;
}

export function LiveAnnouncer() {
	const message = useAnnouncer((s) => s.message);
	return (
		<div aria-live="polite" aria-atomic="true" className="sr-only">
			{message}
		</div>
	);
}
