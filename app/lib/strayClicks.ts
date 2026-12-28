/** What the last single click pressed, by mouse or touch. */
let pressed: { target: Element; name: string | null; at: number; x: number; y: number } | null = null;

/** What Enter was pressed on, if no other key has been since. */
let entered: { target: Element; at: number } | null = null;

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

function onEnter(e: KeyboardEvent) {
	if (e.key !== "Enter") entered = null;
	if (e.key !== "Enter" || !(e.target instanceof Element)) return;
	// Held down, the key repeats, for the first time after about as long.
	if (entered && isGone(entered.target) && (e.repeat || e.timeStamp - entered.at < DOUBLE_TAP_MS)) {
		entered.at = e.timeStamp;
		e.preventDefault();
		e.stopPropagation();
	} else entered = { target: e.target, at: e.timeStamp };
}

/**
 * Drops the rest of a double-click, or of Enter pressed twice, whose first press took away what it was on: a menu's
 * item, a dialog's Close, a link to another page. It would press what came up under the pointer, or has focus now.
 */
export function dropStrayClicks(): void {
	// Preventing mousedown keeps focus where the first click put it.
	for (const type of ["mousedown", "click", "dblclick"] as const) window.addEventListener(type, onPress, true);
	window.addEventListener("keydown", onEnter, true);
}
