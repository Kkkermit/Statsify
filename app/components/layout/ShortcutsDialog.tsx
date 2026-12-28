import { useSettings } from "../../settings/store";
import { WINDOW_FULLSCREEN_KEYS } from "../../visuals/fullscreen";
import { Kbd } from "../ui/Controls";
import { Dialog } from "../ui/Dialog";
import { keyLabel, MOD_KEY } from "../ui/shortcutKeys";

/** Ctrl, or on a Mac ⌘, which the handlers take there too. */
const MOD = keyLabel(MOD_KEY);

/**
 * `keys`: what to press (entries with a space are words between the keys). `withoutSingle`: what
 * still works while single-key shortcuts are off; `null` for nothing, left out when all of it does.
 */
const SHORTCUTS: { keys: string[]; what: string; withoutSingle?: string[] | null }[] = [
	{ keys: ["Space"], what: "Play / pause", withoutSingle: null },
	{ keys: ["Shift", "→"], what: "Next track" },
	{ keys: ["Shift", "←"], what: "Previous track" },
	{ keys: ["S"], what: "Toggle shuffle", withoutSingle: null },
	{ keys: ["R"], what: "Cycle repeat", withoutSingle: null },
	{ keys: ["L"], what: "Show or hide lyrics", withoutSingle: null },
	{ keys: ["Q"], what: "Open the queue (again to hide it beside the page)", withoutSingle: null },
	{ keys: ["F"], what: "Full-screen player (C / L / B: cover, lyrics, both)", withoutSingle: null },
	{ keys: WINDOW_FULLSCREEN_KEYS.split("+").map(keyLabel), what: "Full-screen window (desktop app)" },
	{ keys: ["["], what: "Collapse or expand the sidebar", withoutSingle: null },
	{ keys: [MOD, "+ / −"], what: `Bigger or smaller interface (desktop app; ${MOD} 0 resets)` },
	// One row with both keys: two rows both called "Search" read like a mistake.
	{ keys: ["/", " or ", MOD, "K"], what: "Search", withoutSingle: [MOD, "K"] },
	{
		keys: ["G", "then O / T / R / I / L / N / S"],
		what: "Go to Overview, Top, Recent, Insights, Library, New releases, Settings",
		withoutSingle: null,
	},
	{ keys: ["?"], what: "Show this list", withoutSingle: null },
];

/** The list of keyboard shortcuts (? anywhere). Its code is fetched the first time it opens (AppShell). */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const singleKeys = useSettings((s) => s.singleKeyShortcuts);
	return (
		<Dialog
			open={open}
			onClose={onClose}
			title="Keyboard shortcuts"
			description={
				singleKeys
					? "Shortcuts work anywhere except while typing. Single-key ones can be turned off in Settings, under Keyboard."
					: `Single-key shortcuts are turned off (Settings, Keyboard). Those with Shift, ${MOD} or Esc still work.`
			}
		>
			<dl className="divide-y divide-line">
				{SHORTCUTS.map(({ keys: all, what, withoutSingle }) => {
					// While single-key shortcuts are off, the list shows what still works: keys that do
					// nothing would read as a promise (tooltips and aria-keyshortcuts leave them out too).
					const keys = singleKeys || withoutSingle === undefined ? all : withoutSingle;
					return (
						<div key={what} className="flex items-center justify-between gap-4 py-2.5">
							<dt className="text-sm text-muted">{what}</dt>
							<dd className="flex shrink-0 items-center gap-1">
								{keys ? (
									keys.map((k) =>
										k.includes(" ") ? (
											<span key={k} className="text-xs text-subtle">
												{k}
											</span>
										) : (
											<Kbd key={k}>{k}</Kbd>
										),
									)
								) : (
									<span className="text-xs text-subtle">Off</span>
								)}
							</dd>
						</div>
					);
				})}
			</dl>
		</Dialog>
	);
}
