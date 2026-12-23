import { useEffect } from "react";
import { openDevlog, useDevlogUI } from "../../lib/devlog";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { IS_DESKTOP } from "../../lib/platform";
import { dialogs } from "../../routes";
import { openDevTools } from "./devtools";

/**
 * The developer log's keys, and its panel once someone opens it: Ctrl + Shift + L anywhere
 * toggles the log, F12 opens the desktop app's developer tools.
 */
export function DevlogLayer() {
	const open = useDevlogUI((s) => s.open);
	const panel = useOnDemand(dialogs.devlog, open, () => {
		const { tab, hide } = useDevlogUI.getState();
		hide();
		couldNotOpen("the developer log", () => openDevlog(tab));
	});

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "l") {
				e.preventDefault();
				const ui = useDevlogUI.getState();
				if (ui.open) ui.hide();
				else ui.show();
			} else if (e.key === "F12" && IS_DESKTOP) {
				e.preventDefault();
				openDevTools();
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);

	return panel ? <panel.DevlogPanel /> : null;
}
