import { create } from "zustand";
import { log, openDevlog } from "./devlog";

type ToastTone = "info" | "success" | "error";

interface Toast {
	id: number;
	title: string;
	description?: string;
	tone: ToastTone;
	action?: { label: string; run: () => void };
	/** About Statsify itself: stays when a session ends, which takes the others with it. */
	ofApp?: boolean;
	/** Times the same words came again while it showed: they are put back each time, to be read out. */
	said?: number;
}

interface ToastStore {
	toasts: Toast[];
	push: (t: Omit<Toast, "id">) => number;
	dismiss: (id: number) => void;
	/**
	 * While held (the pointer is over the toasts, or focus in one) none times out; on release each
	 * gets its full time again (WCAG 2.2.1).
	 */
	hold: (held: boolean) => void;
}

let nextId = 1;
/** How long each toast stays, and its pending removal (none while held). */
const lifetimes = new Map<number, { ms: number; timer: number | undefined }>();
let held = false;
/** Longer with a button, which takes time to reach. */
const lifetimeOf = (t: Omit<Toast, "id">) => (t.action ? 8000 : 4500);

export const useToasts = create<ToastStore>()((set, get) => {
	const remove = (id: number) => {
		window.clearTimeout(lifetimes.get(id)?.timer);
		lifetimes.delete(id);
		set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
	};
	const schedule = (id: number) => {
		const life = lifetimes.get(id);
		if (!life) return;
		window.clearTimeout(life.timer);
		life.timer = held ? undefined : window.setTimeout(() => remove(id), life.ms);
	};
	return {
		toasts: [],
		push: (t) => {
			// The same message again restarts the one showing rather than stacking a copy. Not one with
			// Undo: two "Removed Top tracks" are two widgets to bring back.
			const same = get().toasts.find(
				(x) => x.tone === t.tone && x.title === t.title && x.description === t.description && t.action?.label !== "Undo",
			);
			if (same) {
				set((s) => ({ toasts: s.toasts.map((x) => (x.id === same.id ? { ...t, id: same.id, said: (x.said ?? 0) + 1 } : x)) }));
				const life = lifetimes.get(same.id);
				if (life) life.ms = lifetimeOf(t);
				schedule(same.id);
				return same.id;
			}
			const id = nextId++;
			set((s) => {
				// At most four at a time.
				for (const old of s.toasts.slice(0, -3)) {
					window.clearTimeout(lifetimes.get(old.id)?.timer);
					lifetimes.delete(old.id);
				}
				return { toasts: [...s.toasts.slice(-3), { ...t, id }] };
			});
			lifetimes.set(id, { ms: lifetimeOf(t), timer: undefined });
			schedule(id);
			return id;
		},
		dismiss: remove,
		hold: (next) => {
			if (held === next) return;
			held = next;
			for (const id of lifetimes.keys()) schedule(id);
		},
	};
});

interface ToastOptions {
	description?: string;
	tone?: ToastTone;
	action?: Toast["action"];
	ofApp?: boolean;
	/** For the developer log, where the words on screen name a device ("Sam's iPhone") or a file. */
	logAs?: string;
}

export function toast(title: string, options: ToastOptions = {}): number {
	const tone = options.tone ?? "info";
	const message = options.logAs ?? (options.description ? `${title}: ${options.description}` : title);
	log({ kind: tone === "error" ? "error" : "event", source: "toast", message });
	const action = options.action ?? (tone === "error" ? { label: "Technical details", run: () => openDevlog("errors") } : undefined);
	return useToasts.getState().push({ title, description: options.description, tone, action, ofApp: options.ofApp });
}

/** What a screen reader is told politely (route changes, player actions). */
interface AnnounceStore {
	message: string;
	announce: (message: string) => void;
}

export const useAnnouncer = create<AnnounceStore>()((set) => ({
	message: "",
	announce: (message) => {
		set({ message: "" });
		window.setTimeout(() => set({ message }), 50);
	},
}));

export const announce = (message: string) => useAnnouncer.getState().announce(message);
