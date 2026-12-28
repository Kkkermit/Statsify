/** The keys of the app's shortcuts: how they are written on this system, and which work right now. */
import { useCallback } from "react";
import { IS_MAC } from "../../lib/env";
import { useSettings } from "../../settings/store";

const KEY_LABELS: Record<string, string> = {
	ArrowRight: "→",
	ArrowLeft: "←",
	ArrowUp: "↑",
	ArrowDown: "↓",
	Control: IS_MAC ? "⌃" : "Ctrl",
	Alt: IS_MAC ? "⌥" : "Alt",
	Meta: "⌘",
	Escape: "Esc",
};

/** The modifier of the app's Ctrl shortcuts, as `aria-keyshortcuts` names it. */
export const MOD_KEY = IS_MAC ? "Meta" : "Control";

/** What the Alt key is called in words. */
export const ALT_KEY_NAME = IS_MAC ? "Option" : "Alt";

/** Modifiers that make a shortcut more than a single key press (Shift doesn't: "?" is Shift + /). */
const MODIFIERS = new Set(["Control", "Alt", "Meta"]);

export const keysOf = (combo: string) => combo.split("+").filter(Boolean);

export function keyLabel(key: string): string {
	return KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** One character key, with or without Shift: the kind WCAG 2.1.4 lets people turn off (`singleKeyShortcuts`). */
export function isSingleKey(combo: string): boolean {
	const keys = keysOf(combo);
	if (keys.some((k) => MODIFIERS.has(k))) return false;
	const key = keys[keys.length - 1] ?? "";
	return key.length === 1 || key === "Space";
}

/** The combinations of an `aria-keyshortcuts` value that work right now. */
export function workingShortcuts(spec: string | null | undefined, singleKeys: boolean): string | undefined {
	const combos = (spec ?? "")
		.trim()
		.split(/\s+/)
		.filter((c) => c && (singleKeys || !isSingleKey(c)));
	return combos.length ? combos.join(" ") : undefined;
}

/**
 * `aria-keyshortcuts` for a control, without the single-key shortcuts while they are turned off:
 *
 *   const keys = useKeyShortcuts();
 *   <IconButton label="Shuffle" aria-keyshortcuts={keys("S")} />
 */
export function useKeyShortcuts(): (spec: string) => string | undefined {
	const singleKeys = useSettings((s) => s.singleKeyShortcuts);
	return useCallback((spec: string) => workingShortcuts(spec, singleKeys), [singleKeys]);
}
