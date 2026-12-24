import { MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";

export interface MenuItem {
	label: string;
	icon?: ReactNode;
	onSelect: () => void;
	disabled?: boolean;
	/**
	 * A choice rather than an action, read out with its state: one of a group ("radio": Grid or
	 * List) or on and off ("checkbox": the Album column). Drawn by `ChoiceMenu` (ChoiceMenu.tsx),
	 * which loads with the pages that offer choices; a plain Menu draws every item as an action.
	 */
	kind?: "radio" | "checkbox";
	checked?: boolean;
	/** In a `ChoiceMenu`, items next to each other with the same group sit together under it, as a labelled group. */
	group?: string;
}

/** Every kind of item, for moving between them. */
const ITEMS = '[role^="menuitem"]:not([disabled])';

/** A menu item's look, for menus that draw their own items (`ChoiceMenu`). */
export const MENU_ITEM =
	"flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:-outline-offset-2 disabled:opacity-40";

/**
 * Accessible action menu (WAI-ARIA menu button pattern): arrow keys move, Esc closes and
 * returns focus, outside click closes. Rendered in a portal with fixed positioning so it is
 * never clipped by scroll containers or virtualised rows.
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
	/**
	 * Leave the button's whole look (size, shape, colours) to `className`. Without it, `className`
	 * can only add to the round 36 px button: cn() doesn't merge classes, so a size or colour of
	 * its own may lose to the button's.
	 */
	plain?: boolean;
	/** Told when the menu opens and closes, for items worked out only while it is open. */
	onOpenChange?: (open: boolean) => void;
	/** More for its button: a description, keyboard shortcuts, or `data-tip: undefined` for a button whose text says it all. */
	buttonProps?: Partial<Record<"aria-describedby" | "aria-keyshortcuts" | "data-tip" | "data-tip-keys" | "data-testid", string | undefined>>;
	/** Draws the items another way (`ChoiceMenu`); `pick` closes the menu and runs the item. */
	Items?: ComponentType<{ items: MenuItem[]; pick: (item: MenuItem) => void; id: string }>;
}) {
	const [open, setOpen] = useState(false);
	/**
	 * Where it is drawn: the page, or the modal dialog its button is in. A modal dialog sits in the
	 * top layer and makes the rest of the page inert, so a menu outside it would be hidden and dead.
	 */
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
		// Its whole height as drawn (border and all it holds), even while it scrolls in a max height.
		const menu = menuRef.current;
		const height = menu ? menu.scrollHeight + menu.offsetHeight - menu.clientHeight : items.length * 40 + 14;
		const below = window.innerHeight - 8 - (rect.bottom + 4);
		const above = rect.top - 4 - 8;
		// Below its button, unless it only fits above or neither side fits and above has more room.
		// It never covers its button: where it doesn't fit, it scrolls.
		const up = height > below && above > below;
		const room = Math.max(0, up ? above : below);
		// As drawn: `w-60` grows with the interface size (240 px at 100 %).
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

	useEffect(() => {
		if (!open) return;
		// With every item disabled, the menu itself, so Esc still closes it.
		(menuRef.current?.querySelector<HTMLButtonElement>(ITEMS) ?? menuRef.current)?.focus({ preventScroll: true });
		const onDown = (e: PointerEvent) => {
			if (!menuRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) close(false);
		};
		// Follow the button when the page scrolls or resizes; close only once it's off-screen.
		const onMove = () => {
			if (!place()) close(false);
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

	const onMenuKey = (e: KeyboardEvent) => {
		const nodes = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(ITEMS) ?? []);
		const index = nodes.indexOf(document.activeElement as HTMLButtonElement);
		// The page stays put; a menu too tall for the window scrolls the item into its own view.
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
			// The menu sits at the end of the page: put focus back on its button first, so Tab
			// carries on from there (to the next control) instead of falling off the page.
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
						: // Open or not, never both: cn() doesn't merge, so text-muted beside text-fg would win.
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
								// Focus went elsewhere on the page: left open, it would hear neither Esc nor the arrow
								// keys. Focus lost to another window has nowhere to go to, and leaves it open.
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
