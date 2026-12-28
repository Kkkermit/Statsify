/** What the last single click pressed, by mouse or touch. */
let pressed: { target: Element; name: string | null; at: number; x: number; y: number } | null = null;

/** iOS counts no clicks: there, a tap this soon after another, on the same place, is the same double tap. */
const DOUBLE_TAP_MS = 500;
const DOUBLE_TAP_PX = 24;

const CONTROL = "a, button, input, [role=button], [role^=menuitem]";
/** Null for what isn't a control. */
const nameOf = (el: Element) => (el.matches(CONTROL) ? (el.getAttribute("aria-label") ?? el.textContent) : null);
const isGone = (el: Element) => !el.isConnected || Boolean(el.closest("[inert], dialog:not([open])"));

function sameDoubleClick(e: MouseEvent): boolean {
	if (!pressed) return false;
	if (e.detail > 1) return true;
	if ((e as PointerEvent).pointerType === "mouse" || e.type !== "click") return false;
	return e.timeStamp - pressed.at < DOUBLE_TAP_MS && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < DOUBLE_TAP_PX;
}

function onPress(e: MouseEvent) {
	// A press by keyboard has no `detail`.
	if (!e.detail || !(e.target instanceof Element)) return;
	const target = e.target.closest(CONTROL) ?? e.target;
	const name = nameOf(target);
	if (sameDoubleClick(e)) {
		// The same control in its place takes the click: the next toast's Dismiss, say.
		if (pressed && isGone(pressed.target) && (name === null || name !== pressed.name)) {
			e.preventDefault();
			e.stopPropagation();
		}
	} else if (e.type === "click") pressed = { target, name, at: e.timeStamp, x: e.clientX, y: e.clientY };
}

/**
 * Drops the rest of a double-click whose first click took away what it pressed: a menu's item, a dialog's Close,
 * a link to another page. It would press whatever came up under the pointer.
 */
export function dropStrayClicks(): void {
	// Preventing mousedown keeps focus where the first click put it.
	for (const type of ["mousedown", "click", "dblclick"] as const) window.addEventListener(type, onPress, true);
}
