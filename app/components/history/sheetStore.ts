import { create } from "zustand";
import type { EntityRef } from "../../analytics/entities";
import type { Range } from "../../analytics/history";

export interface SheetEntry {
	ref: EntityRef;
	/** The period it was opened from: its totals show beside the all-time ones. */
	range?: Range;
	/** "Past month". */
	rangeLabel?: string;
}

interface SheetStore {
	stack: SheetEntry[];
	/** Reached from inside the sheet, by `push` or Back. */
	navigated: boolean;
	open: (entry: SheetEntry) => void;
	push: (entry: SheetEntry) => void;
	back: () => void;
	close: () => void;
}

export const useEntitySheet = create<SheetStore>()((set) => ({
	stack: [],
	navigated: false,
	open: (entry) => set({ stack: [entry], navigated: false }),
	push: (entry) => set((s) => ({ stack: [...s.stack.slice(-9), entry], navigated: true })),
	back: () => set((s) => ({ stack: s.stack.slice(0, -1), navigated: true })),
	close: () => set({ stack: [], navigated: false }),
}));

export const openEntity = (entry: SheetEntry) => useEntitySheet.getState().open(entry);
