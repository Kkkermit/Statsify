/** Checks for values from storage, the network or the IPC bridge, which may hold anything. */

/** `v` to be read field by field, if it is a plain object. */
export const asRecord = (v: unknown): Record<string, unknown> | undefined =>
	v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

export const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const pick = <T extends string | number>(v: unknown, allowed: readonly T[], fallback: T): T =>
	(allowed as readonly unknown[]).includes(v) ? (v as T) : fallback;

export const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);

export const clamped = (v: unknown, min: number, max: number, fallback: number): number =>
	isNumber(v) ? Math.min(max, Math.max(min, v)) : fallback;
