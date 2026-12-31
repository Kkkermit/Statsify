import { ArrowLeft, ArrowRight, Bug, ClipboardCopy, Keyboard, RotateCw, SquareTerminal } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { copyText } from "../../lib/clipboard";
import { devlog, openDevlog } from "../../lib/devlog";
import { IS_DESKTOP, IS_MAC } from "../../lib/platform";
import { useSettings } from "../../settings/store";
import { openShortcuts } from "../layout/shortcutsStore";
import { useTopDialog } from "../ui/openDialogs";
import { openDevTools } from "./devtools";

interface Item {
	label: string;
	icon: ReactNode;
	keys?: string;
	run: () => void;
	separatorBefore?: boolean;
}

/** Where the menu was asked for, and what was selected then. */
export interface MenuRequest {
	x: number;
	y: number;
	selection: string;
}

function itemsFor(selection: string): Item[] {
	const copies = Boolean(selection.trim());
	return [
		...(copies ? [{ label: "Copy", icon: <ClipboardCopy />, keys: IS_MAC ? "⌘C" : "Ctrl C", run: () => void copyText(selection, "Copied") }] : []),
		// The Mac's WebView has no keys for back, forward and reload.
		{ label: "Back", icon: <ArrowLeft />, keys: IS_MAC ? undefined : "Alt ←", run: () => history.back(), separatorBefore: copies },
		{ label: "Forward", icon: <ArrowRight />, keys: IS_MAC ? undefined : "Alt →", run: () => history.forward() },
		{ label: "Reload", icon: <RotateCw />, keys: IS_MAC ? undefined : "Ctrl R", run: () => location.reload() },
		{ label: "Developer log", icon: <Bug />, keys: IS_MAC ? "⇧⌘L" : "Ctrl Shift L", run: () => openDevlog(), separatorBefore: true },
		{ label: "Developer tools", icon: <SquareTerminal />, keys: IS_DESKTOP ? "F12" : undefined, run: openDevTools },
		// The shortcuts belong to the app shell: the landing and set-up pages have none.
		...(document.querySelector("[data-shell]")
			? [{ label: "Keyboard shortcuts", icon: <Keyboard />, keys: useSettings.getState().singleKeyShortcuts ? "?" : undefined, run: openShortcuts }]
			: []),
	];
}

/**
 * The app's right-click menu, drawn where `menu` says. `onClose` hears whether focus should go back to
 * where it was: not when the user clicked, scrolled or went elsewhere.
 */
export function ContextMenu({ menu, onClose }: { menu: MenuRequest; onClose: (giveBackFocus: boolean) => void }) {
	// Drawn inside an open modal dialog: the rest of the page is inert.
	const dialog = useTopDialog();
	const boxRef = useRef<HTMLDivElement>(null);
	const closed = useEffectEvent(onClose);

	useEffect(() => {
		const close = () => closed(false);
		const onDown = (e: PointerEvent) => {
			if (!boxRef.current?.contains(e.target as Node)) close();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				closed(true);
			}
		};
		// Scroll events come with the next frame: one in the menu's first frame is from scrolling done before it opened.
		let settled = false;
		const frame = requestAnimationFrame(() => {
			settled = true;
		});
		const onScroll = () => {
			if (settled) close();
		};
		document.addEventListener("pointerdown", onDown, true);
		document.addEventListener("keydown", onKey, true);
		window.addEventListener("scroll", onScroll, true);
		window.addEventListener("resize", close);
		window.addEventListener("blur", close);
		return () => {
			document.removeEventListener("pointerdown", onDown, true);
			document.removeEventListener("keydown", onKey, true);
			cancelAnimationFrame(frame);
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("resize", close);
			window.removeEventListener("blur", close);
		};
	}, [menu]);

	// Kept on screen by its layout size: it pops in from a little smaller, so its box on screen would fall short.
	useLayoutEffect(() => {
		const box = boxRef.current;
		if (!box) return;
		const width = box.offsetWidth;
		const height = box.offsetHeight;
		box.style.left = `${Math.max(4, Math.min(menu.x, innerWidth - width - 4))}px`;
		box.style.top = `${Math.max(4, Math.min(menu.y, innerHeight - height - 4))}px`;
		box.style.visibility = "visible";
		// Without scrolling: the browser would scroll a dialog to reveal the menu, and any scroll closes the menu.
		box.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus({ preventScroll: true });
	}, [menu]);

	const pick = (item: Item) => {
		onClose(true);
		devlog.event("menu", `Right-click: ${item.label}`);
		item.run();
	};
	const onKeyDown = (e: ReactKeyboardEvent) => {
		const items = [...(boxRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
		const i = items.indexOf(document.activeElement as HTMLButtonElement);
		const target = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
		if (target !== undefined) {
			e.preventDefault();
			items[(target + items.length) % items.length]?.focus({ preventScroll: true });
		} else if (e.key === "Tab") {
			e.preventDefault();
			onClose(true);
		}
	};

	return createPortal(
		<div
			ref={boxRef}
			role="menu"
			aria-label="Menu"
			data-context-menu
			onKeyDown={onKeyDown}
			style={{ left: menu.x, top: menu.y, visibility: "hidden" }}
			className="fixed z-[96] min-w-56 animate-[tip-in_120ms_var(--ease-out-expo)] rounded-xl border border-line-strong bg-surface-3 p-1 text-sm shadow-pop"
		>
			{itemsFor(menu.selection).map((item) => (
				<div key={item.label}>
					{item.separatorBefore ? <div role="separator" className="my-1 h-px bg-line" /> : null}
					<button
						type="button"
						role="menuitem"
						onClick={() => pick(item)}
						className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-fg hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2 [&_svg]:size-4 [&_svg]:text-muted"
					>
						<span aria-hidden>{item.icon}</span>
						<span className="flex-1">{item.label}</span>
						{item.keys ? <span className="text-xs text-subtle">{item.keys}</span> : null}
					</button>
				</div>
			))}
			{!IS_DESKTOP ? <p className="border-t border-line px-2.5 pt-1.5 pb-1 text-[11px] text-subtle">Shift + right-click for the browser's menu</p> : null}
		</div>,
		dialog ?? document.body,
	);
}
