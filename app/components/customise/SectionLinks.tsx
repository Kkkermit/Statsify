import type { ComponentProps } from "react";
import { useLanding } from "../../lib/landing";
import { useSections } from "../../settings/pageOptions";
import { settingHash } from "../settings/settingsIndex";
import { JumpLinks } from "../ui/JumpLinks";
import type { CustomisableSections } from "./CustomisableSections";
import { useCustomising } from "./customiseStore";

/** The name of a section, or of a card in one: `#forgotten-favourites` leads to that card. */
function nameOf(id: string): HTMLElement | null | undefined {
	const section = document.querySelector(`[data-section="${CSS.escape(id)}"]`)?.previousElementSibling;
	// Charts' own name is only for screen readers, which leaves no focus to see.
	const name = section?.querySelector<HTMLElement>("h2:not(.sr-only), h3");
	const names = Array.from(document.querySelectorAll<HTMLElement>("#main :is(h2, h3)"));
	return name ?? names.find((heading) => settingHash(heading.textContent) === id);
}

/** Above CustomisableSections with the same ones, on a page too long to scroll through. */
export function SectionLinks({ page, sections, defaults }: ComponentProps<typeof CustomisableSections>) {
	const { order, hidden } = useSections(page, defaults);
	const shown = order.flatMap((id) => (hidden.includes(id) ? [] : sections.filter((s) => s.id === id)));
	const editing = useCustomising(page);
	useLanding(nameOf);
	return editing || shown.length < 2 ? null : <JumpLinks links={shown} className="mb-6" />;
}
