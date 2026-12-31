import { useEffect, useRef, useState } from "react";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { dialogs } from "../../routes";
import type { MenuRequest } from "./ContextMenu";

/** Text fields keep the browser's menu, for cut, paste and spelling. */
function wantsNativeMenu(target: EventTarget | null): boolean {
	return target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

/** Opens the app's menu on a right-click. Shift + right-click, and text fields, show the browser's own instead. */
export function ContextMenuLayer() {
	const [menu, setMenu] = useState<MenuRequest | null>(null);
	// Where focus goes back to as the menu closes, unless the user clicked away.
	const returnTo = useRef<HTMLElement | null>(null);
	const code = useOnDemand(dialogs.contextMenu, menu !== null, () => {
		setMenu(null);
		couldNotOpen("the menu", () => setMenu(menu));
	});

	useEffect(() => {
		const onContext = (e: MouseEvent) => {
			if (e.shiftKey || wantsNativeMenu(e.target)) return;
			e.preventDefault();
			const active = document.activeElement;
			if (!active?.closest("[data-context-menu]")) returnTo.current = active instanceof HTMLElement ? active : null;
			setMenu({ x: e.clientX, y: e.clientY, selection: window.getSelection()?.toString() ?? "" });
		};
		document.addEventListener("contextmenu", onContext);
		return () => document.removeEventListener("contextmenu", onContext);
	}, []);

	if (!code || !menu) return null;
	return (
		<code.ContextMenu
			menu={menu}
			onClose={(giveBackFocus) => {
				setMenu(null);
				if (giveBackFocus && returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
			}}
		/>
	);
}
