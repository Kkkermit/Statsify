import { useEffect } from "react";
import { useLocation } from "react-router";
import { settingHash } from "./settingsIndex";

/** Opened at a setting (`/settings#interface-size`): brings it into view and puts focus on its name. */
export function useLinkedSetting(): void {
	const { hash, key } = useLocation();
	useEffect(() => {
		if (!hash) return;
		// After useRouteFocus has put focus on the page's heading.
		const id = window.setTimeout(() => {
			const names = Array.from(document.querySelectorAll<HTMLElement>("#main h2, #main p, #main label"));
			const name = names.find((el) => `#${settingHash(el.textContent ?? "")}` === hash);
			if (!name) return;
			name.tabIndex = -1;
			name.dataset.found = "";
			name.focus({ preventScroll: true });
			name.scrollIntoView({ block: name.tagName === "H2" ? "start" : "center" });
		}, 200);
		return () => window.clearTimeout(id);
	}, [hash, key]);
}
