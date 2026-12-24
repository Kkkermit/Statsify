/** The editors of customise mode, which put a page's items in edit frames. */
import { Eye, LayoutDashboard } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import { announce } from "../../lib/notify";
import {
	MAX_WIDGETS,
	overviewRows,
	setOverviewWidgets,
	useLayout,
	useOverviewWidgets,
	type SectionsPage,
	type WidgetInstance,
} from "../../settings/layout";
import { setSections, useSections } from "../../settings/pageOptions";
import { Button } from "../ui/Button";
import { ALT_KEY_NAME } from "../ui/tips";
import { AddWidget } from "../widgets/AddWidget";
import type { WidgetHost } from "../widgets/registry";
import { widgetLabel, widgetMenu } from "../widgets/widgetMenu";
import type { SectionDef } from "./CustomisableSections";
import { CustomiseBar } from "./CustomiseBar";
import { EditFrame } from "./EditFrame";
import { focusAfter, focusItem, moveAmong, offerUndo, returnWidget } from "./editing";
import { moveItem } from "./reorder";
import { useReorder } from "./useReorder";

/**
 * The Overview in customise mode: every widget in an edit frame, in the same rows as on the page
 * (half-width ones in pairs), to drag in reading order, move from its menu, change or remove, and
 * the gallery to add more. `host` is what the widgets' side needs from the page (registry.ts).
 */
export function OverviewEditor({ render, host }: { render: (widget: WidgetInstance) => ReactNode; host: WidgetHost }) {
	const widgets = useOverviewWidgets();
	const listRef = useRef<HTMLOListElement>(null);
	const hintId = useId();
	const keys = widgets.map((w) => w.id);
	const label = (w: WidgetInstance | undefined) => (w ? widgetLabel(w, host) : "widget");
	const nameOf = (id: string) => label(useLayout.getState().overview.find((w) => w.id === id));
	const reorder = useReorder({
		listRef,
		keys,
		nameOf,
		axis: "grid",
		handle: "[data-drag-handle]",
		move: (id, to) => {
			const now = useLayout.getState().overview;
			setOverviewWidgets(
				moveItem(
					now,
					now.findIndex((w) => w.id === id),
					to,
				),
			);
		},
	});
	const remove = (widget: WidgetInstance, index: number) => {
		setOverviewWidgets(useLayout.getState().overview.filter((w) => w.id !== widget.id));
		const undo = () => {
			const back = returnWidget(useLayout.getState().overview, widget, index);
			if (!back)
				return offerUndo(
					`No room for ${label(widget)}`,
					undo,
					`The Overview holds up to ${MAX_WIDGETS} widgets. Remove one, then choose Undo again.`,
				);
			setOverviewWidgets(back);
			focusItem(back[Math.min(index, back.length - 1)].id);
		};
		offerUndo(`Removed ${label(widget)}`, undo);
		focusAfter(listRef.current, index);
	};
	// A half-width widget without a partner spans its row, as on the page.
	const alone = new Set(overviewRows(widgets).flatMap((row) => (row.length === 1 ? [row[0].id] : [])));
	const add = <AddWidget host={host} onAdded={focusItem} />;

	if (!widgets.length)
		return (
			<>
				<CustomiseBar add={add} />
				<div className="grid place-items-center gap-3 rounded-2xl border-2 border-dashed border-line-strong px-6 py-12 text-center">
					<LayoutDashboard aria-hidden className="size-8 text-muted" />
					<p className="font-semibold">Nothing on your Overview</p>
					<p className="max-w-md text-sm text-muted">
						Add a widget from the bar above, or reset the page to its default.
					</p>
				</div>
			</>
		);
	return (
		<div className="@container">
			<CustomiseBar add={add} />
			<p id={hintId} className="sr-only">
				Drag the widget by its header, use its options menu, or press {ALT_KEY_NAME} with the up or down arrow to move
				it.
			</p>
			<ol
				ref={listRef}
				aria-label="Overview widgets"
				className="grid grid-cols-1 gap-4 select-none @min-[58rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]"
				{...reorder.listProps}
			>
				{widgets.map((w, i) => (
					<EditFrame
						key={w.id}
						itemKey={w.id}
						name={label(w)}
						index={i}
						count={widgets.length}
						reorder={reorder}
						hintId={hintId}
						removeLabel="Remove"
						onRemove={() => remove(w, i)}
						options={widgetMenu(w, host)}
						className={alone.has(w.id) ? "@min-[58rem]:col-span-2" : undefined}
					>
						{render(w)}
					</EditFrame>
				))}
			</ol>
		</div>
	);
}

/**
 * A page's sections in customise mode: each in an edit frame to move or hide, and the hidden ones
 * in a tray below, each with Show. `sections` are those on the page now; `defaults`, every
 * section it knows, in their default order.
 */
export function SectionsEditor({
	page,
	sections,
	defaults,
}: {
	page: SectionsPage;
	sections: SectionDef[];
	defaults: readonly string[];
}) {
	const { order, hidden } = useSections(page, defaults);
	const listRef = useRef<HTMLOListElement>(null);
	const hintId = useId();
	const trayId = useId();
	const byId = new Map(sections.map((s) => [s.id, s]));
	const shown = order.filter((id) => byId.has(id) && !hidden.includes(id));
	const tray = order.filter((id) => byId.has(id) && hidden.includes(id));
	const nameOf = (id: string) => byId.get(id)?.title ?? "section";
	const reorder = useReorder({
		listRef,
		keys: shown,
		nameOf,
		handle: "[data-drag-handle]",
		move: (id, to) => setSections(page, { order: moveAmong(order, shown, id, to), hidden }),
	});
	const hide = (id: string, index: number) => {
		setSections(page, { order, hidden: [...hidden, id] });
		announce(`${nameOf(id)} hidden. Show it again from Hidden sections, below.`);
		focusAfter(listRef.current, index);
	};
	const show = (id: string) => {
		setSections(page, { order, hidden: hidden.filter((h) => h !== id) });
		announce(`${nameOf(id)} shown`);
		focusItem(id);
	};

	return (
		<div>
			<CustomiseBar />
			<p id={hintId} className="sr-only">
				Drag the section by its header, use its options menu, or press {ALT_KEY_NAME} with the up or down arrow to move
				it.
			</p>
			{shown.length ? (
				<ol ref={listRef} aria-label="Sections" className="grid grid-cols-1 gap-4 select-none" {...reorder.listProps}>
					{shown.map((id, i) => (
						<EditFrame
							key={id}
							itemKey={id}
							name={nameOf(id)}
							index={i}
							count={shown.length}
							reorder={reorder}
							hintId={hintId}
							removeLabel="Hide"
							onRemove={() => hide(id, i)}
						>
							{byId.get(id)?.content}
						</EditFrame>
					))}
				</ol>
			) : (
				<p className="rounded-2xl border-2 border-dashed border-line-strong px-6 py-10 text-center text-sm text-muted">
					Every section is hidden. Show them from the tray below.
				</p>
			)}
			{tray.length ? (
				<section aria-labelledby={trayId} className="mt-6 rounded-2xl border border-line-strong bg-surface-2 p-4">
					<h2 id={trayId} className="text-sm font-bold">
						Hidden sections
					</h2>
					<ul className="mt-3 flex flex-wrap gap-2">
						{tray.map((id) => (
							<li key={id}>
								<Button
									variant="outline"
									size="sm"
									icon={<Eye aria-hidden className="size-4" />}
									onClick={() => show(id)}
								>
									Show {nameOf(id)}
								</Button>
							</li>
						))}
					</ul>
				</section>
			) : null}
		</div>
	);
}
