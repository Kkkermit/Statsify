/** The rows the gallery and the playlist picker list: the whole row is its button's target, ringed while the button has focus. */
export const ROW =
	"relative flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-surface-2 has-[button:focus-visible]:bg-surface-2 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-offset-[-2px] has-[button:focus-visible]:outline-accent-text";
/** The row's button: its name alone, stretched over the row (what it says about itself is its description). */
export const ROW_BUTTON =
	"block max-w-full truncate text-left font-semibold text-fg after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none";
