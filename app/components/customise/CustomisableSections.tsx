import { Fragment, lazy, Suspense, type ReactNode } from "react";
import type { SectionsPage } from "../../settings/layout";
import { useSections } from "../../settings/pageOptions";
import { loadCustomise, useCustomising } from "./customiseStore";

const SectionsEditor = lazy(() => loadCustomise().then((m) => ({ default: m.SectionsEditor })));

export interface SectionDef {
	/** `^[a-z0-9-]{1,24}$`, the same in every version: the saved order and hidden list use it. */
	id: string;
	/** Its name in customise mode ("Options for Records", "Show Records"). */
	title: string;
	content: ReactNode;
}

/**
 * A page's sections in the order chosen for it, without those hidden. `sections` are those on the
 * page now; `defaults` is every one it knows, in their default order: some only show at times
 * (Podcasts, with podcasts in the history), and keep their places while they're away.
 */
export function CustomisableSections({
	page,
	sections,
	defaults,
}: {
	page: SectionsPage;
	sections: SectionDef[];
	defaults: readonly string[];
}) {
	const { order, hidden } = useSections(page, defaults);
	const editing = useCustomising(page);
	const plain = order.map((id) => {
		const section = hidden.includes(id) ? undefined : sections.find((s) => s.id === id);
		return section ? <Fragment key={id}>{section.content}</Fragment> : null;
	});
	// The page as it is for the moment the editor takes to draw.
	return editing ? (
		<Suspense fallback={plain}>
			<SectionsEditor page={page} sections={sections} defaults={defaults} />
		</Suspense>
	) : (
		plain
	);
}
