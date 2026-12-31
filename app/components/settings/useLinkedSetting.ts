import { useLanding } from "../../lib/landing";
import { settingHash } from "./settingsIndex";

/** Opened at a setting (`/settings#interface-size`): brings it into view and puts focus on its name. */
export function useLinkedSetting(): void {
	useLanding((id) => {
		const names = Array.from(document.querySelectorAll<HTMLElement>("#main h2, #main p, #main label"));
		return names.find((el) => settingHash(el.textContent ?? "") === id);
	});
}
