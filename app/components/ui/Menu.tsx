import { MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";

export interface MenuItem {
	label: string;
	icon?: ReactNode;
	onSelect: () => void;
	disabled?: boolean;
	/** A choice, read out with its state: one of a group, or on and off. Only `ChoiceMenu` draws it as one. */
	kind?: "radio" | "checkbox";
	checked?: boolean;
	/** In a `ChoiceMenu`, neighbours with the same group sit under it as their heading. */
	group?: string;
}

const ITEMS = '[role^="menuitem"]:not([disabled])';

/** With every item disabled, the menu itself takes focus, so Esc still closes it. */
const focusFirst = (menu: HTMLElement | null) => (menu?.querySelector<HTMLButtonElement>(ITEMS) ?? menu)?.focus({ preventScroll: true });

/** An item's look, for menus that draw their own (`ChoiceMenu`). */
export const MENU_ITEM =
	"flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:-outline-offset-2 disabled:opacity-40";

/**
 * The WAI-ARIA menu button. Drawn in a portal at a fixed position, so scroll containers and virtualised rows
 * never clip it.
 */
export function Menu({
	items,
	label,
	className,
	trigger,
	plain,
	onOpenChange,
	buttonProps,
	Items,
}: {
	items: MenuItem[];
	label: string;
	className?: string;
	trigger?: ReactNode;
	/** Leaves the button's whole look to `className`, which otherwise can only add to it: cn() doesn't merge classes. */
	plain?: boolean;
	/** For items worked out only while the menu is open. */
	onOpenChange?: (open: boolean) => void;
	/** `data-tip: undefined` suits a button whose text says it all. */
	buttonProps?: Partial<Record<"aria-describedby" | "aria-keyshortcuts" | "data-tip" | "data-tip-keys" | "data-testid", string | undefined>>;
	/** Draws the items another way; `pick` closes the menu and runs the item. */
	Items?: ComponentType<{ items: MenuItem[]; pick: (item: MenuItem) => void; id: string }>;
}) {
	const [open, setOpen] = useState(false);
	// The page, or the modal dialog its button is in: outside that dialog the menu would be hidden and inert.
	const [host, setHost] = useState<HTMLElement | null>(null);
	const [pos, setPos] = useState<{ top: number; left: number; up: boolean; maxHeight?: number }>({ top: 0, left: 0, up: false });
	const buttonRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const id = useId();

	const show = (next: boolean) => {
		setHost(buttonRef.current?.closest("dialog") ?? document.body);
		setOpen(next);
	};

	const close = useCallback((focusButton = true) => {
		setOpen(false);
		if (focusButton) buttonRef.current?.focus();
	}, []);
	const pick = (item: MenuItem) => {
		close();
		item.onSelect();
	};

	const place = useCallback(() => {
		const button = buttonRef.current;
		if (!button) return false;
		const rect = button.getBoundingClientRect();
		if (rect.bottom < 0 || rect.top > window.innerHeight) return false;
		// Its whole height, borders included, even while it scrolls in a max height.
		const menu = menuRef.current;
		const height = menu ? menu.scrollHeight + menu.offsetHeight - menu.clientHeight : items.length * 40 + 14;
		const below = window.innerHeight - 8 - (rect.bottom + 4);
		const above = rect.top - 4 - 8;
		// Below its button, unless above has more room and below too little. Too tall for either, it scrolls
		// rather than cover its button.
		const up = height > below && above > below;
		const room = Math.max(0, up ? above : below);
		// `w-60` grows with the interface size.
		const width = menu?.offsetWidth ?? 240;
		setPos({
			top: up ? rect.top - 4 - Math.min(height, room) : rect.bottom + 4,
			left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
			up,
			maxHeight: room,
		});
		return true;
	}, [items.length]);

	useLayoutEffect(() => {
		if (open) place();
	}, [open, place]);

	useEffect(() => {
		onOpenChange?.(open);
	}, [open, onOpenChange]);

	// An item that changes while it has the focus takes it along: the menu would hear no more keys.
	useLayoutEffect(() => {
		if (open && document.activeElement === document.body) focusFirst(menuRef.current);
	});

	// The button can have the focus instead: a press on it let go elsewhere is no click.
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || menuRef.current?.contains(document.activeElement)) return;
			e.preventDefault();
			close();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [open, close]);

	useEffect(() => {
		if (!open) return;
		focusFirst(menuRef.current);
		const onDown = (e: PointerEvent) => {
			if (!menuRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) close(false);
		};
		// Follows its button, and closes once that is off-screen. Focus goes back to it without scrolling to it.
		const onMove = () => {
			if (place()) return;
			const focused = menuRef.current?.contains(document.activeElement);
			close(false);
			if (focused) buttonRef.current?.focus({ preventScroll: true });
		};
		document.addEventListener("pointerdown", onDown);
		window.addEventListener("resize", onMove);
		document.addEventListener("scroll", onMove, true);
		return () => {
			document.removeEventListener("pointerdown", onDown);
			window.removeEventListener("resize", onMove);
			document.removeEventListener("scroll", onMove, true);
		};
	}, [open, close, place]);

	const onMenuKey = (e: ReactKeyboardEvent) => {
		const nodes = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(ITEMS) ?? []);
		const index = nodes.indexOf(document.activeElement as HTMLButtonElement);
		// Scrolls inside a menu too tall for the window, never the page.
		const focusItem = (item: HTMLButtonElement | undefined) => {
			item?.focus({ preventScroll: true });
			item?.scrollIntoView({ block: "nearest" });
		};
		if (e.key === "Escape") {
			e.preventDefault();
			close();
		} else if (e.key === "ArrowDown") {
			e.preventDefault();
			focusItem(nodes[(index + 1) % nodes.length]);
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			focusItem(nodes[(index - 1 + nodes.length) % nodes.length]);
		} else if (e.key === "Home") {
			e.preventDefault();
			focusItem(nodes[0]);
		} else if (e.key === "End") {
			e.preventDefault();
			focusItem(nodes[nodes.length - 1]);
		} else if (e.key === "Tab") {
			// The menu is at the end of the page: from its button, Tab goes on to the next control.
			close();
		}
	};

	return (
		<>
			<button
				ref={buttonRef}
				type="button"
				aria-label={label}
				data-tip={label}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls={open ? id : undefined}
				onClick={(e) => {
					e.stopPropagation();
					show(!open);
				}}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown" && !e.altKey && !e.ctrlKey && !e.metaKey) {
						e.preventDefault();
						show(true);
					}
				}}
				className={
					plain
						? className
						: // Never both colours: cn() doesn't merge, and text-muted beside text-fg would win.
							cn("inline-grid size-9 place-items-center rounded-full transition-colors hover:bg-surface-3 hover:text-fg", open ? "bg-surface-3 text-fg" : "text-muted", className)
				}
				{...buttonProps}
			>
				{trigger ?? <MoreHorizontal aria-hidden className="size-5" />}
			</button>
			{open && host
				? createPortal(
						<div
							ref={menuRef}
							id={id}
							role="menu"
							aria-label={label}
							tabIndex={-1}
							onKeyDown={onMenuKey}
							onBlur={(e) => {
								// Left open with focus elsewhere on the page, it would hear neither Esc nor the arrow keys.
								// Focus lost to another window (no relatedTarget) leaves it open.
								const to = e.relatedTarget;
								if (to && !e.currentTarget.contains(to) && !buttonRef.current?.contains(to)) close(false);
							}}
							style={{ top: pos.top, left: pos.left, maxHeight: pos.maxHeight }}
							className={cn(
								"fixed z-[70] w-60 animate-pop overflow-y-auto overscroll-contain rounded-xl border border-line-strong bg-surface-2 p-1.5 text-fg shadow-pop",
								pos.up ? "origin-bottom-right" : "origin-top-right",
							)}
						>
							{Items ? (
								<Items items={items} pick={pick} id={id} />
							) : (
								items.map((item) => (
									<button
										key={item.label}
										type="button"
										role="menuitem"
										disabled={item.disabled}
										onClick={(e) => {
											e.stopPropagation();
											pick(item);
										}}
										className={MENU_ITEM}
									>
										{item.icon ? <span aria-hidden className="text-muted [&_svg]:size-4">{item.icon}</span> : null}
										{item.label}
									</button>
								))
							)}
						</div>,
						host,
					)
				: null}
		</>
	);
}
