/** The editors of customise mode, which put a page's items in edit frames. */
import { Eye, LayoutDashboard } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import { announce, toast } from "../../lib/notify";
import {
	overviewRows,
	setOverviewWidgets,
	useLayout,
	useOverviewWidgets,
	type SectionsPage,
	type WidgetInstance,
} from "../../settings/layout";
import { setSections, useSections } from "../../settings/pageOptions";
import { Button } from "../ui/Button";
import type { SectionDef } from "./CustomisableSections";
import { CustomiseBar } from "./CustomiseBar";
import { EditFrame } from "./EditFrame";
import { focusAfter, focusItem, moveAmong, widgetLabel } from "./editing";
import { moveItem } from "./reorder";
import { useReorder } from "./useReorder";

/**
 * The Overview in customise mode: every widget in an edit frame, in the same rows as on the page
 * (half-width ones in pairs), to drag in reading order, move from its menu, resize or remove.
 */
export function OverviewEditor({ render }: { render: (widget: WidgetInstance) => ReactNode }) {
	const widgets = useOverviewWidgets();
	const listRef = useRef<HTMLOListElement>(null);
	const hintId = useId();
	const keys = widgets.map((w) => w.id);
	const nameOf = (id: string) => widgetLabel(useLayout.getState().overview.find((w) => w.id === id));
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
	const update = (id: string, change: Partial<WidgetInstance>) =>
		setOverviewWidgets(useLayout.getState().overview.map((w) => (w.id === id ? { ...w, ...change } : w)));
	const remove = (widget: WidgetInstance, index: number) => {
		setOverviewWidgets(useLayout.getState().overview.filter((w) => w.id !== widget.id));
		toast(`Removed ${widgetLabel(widget)}`, {
			action: {
				label: "Undo",
				run: () => {
					const now = useLayout.getState().overview;
					if (now.some((w) => w.id === widget.id)) return;
					setOverviewWidgets([...now.slice(0, index), widget, ...now.slice(index)]);
					focusItem(widget.id);
				},
			},
		});
		focusAfter(listRef.current, index);
	};
	// A half-width widget without a partner spans its row, as on the page.
	const alone = new Set(overviewRows(widgets).flatMap((row) => (row.length === 1 ? [row[0].id] : [])));

	if (!widgets.length)
		return (
			<>
				<CustomiseBar />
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
			<CustomiseBar />
			<p id={hintId} className="sr-only">
				Drag the widget by its header, use its options menu, or press Alt with the up or down arrow to move it.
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
						name={widgetLabel(w)}
						index={i}
						count={widgets.length}
						reorder={reorder}
						hintId={hintId}
						removeLabel="Remove"
						onRemove={() => remove(w, i)}
						options={[
							{
								label: "Full width",
								kind: "radio",
								group: "Width",
								checked: w.width === "full",
								onSelect: () => update(w.id, { width: "full" }),
							},
							{
								label: "Half width",
								kind: "radio",
								group: "Width",
								checked: w.width === "half",
								onSelect: () => update(w.id, { width: "half" }),
							},
						]}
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
				Drag the section by its header, use its options menu, or press Alt with the up or down arrow to move it.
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
