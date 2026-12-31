import { Fragment, lazy, Suspense, type ReactNode } from "react";
import type { SectionsPage } from "../../settings/layout";
import { useSections } from "../../settings/pageOptions";
import { loadCustomise, useCustomising } from "./customiseStore";

const SectionsEditor = lazy(() => loadCustomise().then((m) => ({ default: m.SectionsEditor })));

export interface SectionDef {
	/** Kept for good: the saved order and hidden list use it. `^[a-z0-9-]{1,24}$` */
	id: string;
	title: string;
	content: ReactNode;
}

/**
 * `sections` are those on the page now; `defaults` is every one it knows, in their default order, so that one
 * shown only at times (Podcasts) keeps its place while it's away.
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
		// The mark is where SectionLinks finds a section. After it: the first is spaced as the first child.
		return section ? (
			<Fragment key={id}>
				{section.content}
				<span hidden data-section={id} />
			</Fragment>
		) : null;
	});
	// The page as it is, for the moment the editor takes to draw.
	return editing ? (
		<Suspense fallback={plain}>
			<SectionsEditor page={page} sections={sections} defaults={defaults} />
		</Suspense>
	) : (
		plain
	);
}
