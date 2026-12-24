import { Check, Plus, RotateCcw } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { isTypingTarget } from "../../lib/hooks";
import { announce, toast } from "../../lib/notify";
import {
	DEFAULT_OVERVIEW,
	defaultOverview,
	MAX_WIDGETS,
	setOverviewWidgets,
	useLayout,
	useOverviewWidgets,
	type WidgetType,
} from "../../settings/layout";
import { setSections } from "../../settings/pageOptions";
import { Button } from "../ui/Button";
import { Menu } from "../ui/Menu";
import { useAuth } from "../../spotify/auth";
import { endCustomise, useCustomise, type CustomisePage } from "./customiseStore";
import { CUSTOMISE_NAMES, focusItem, leave, takePart, WIDGET_LABELS } from "./editing";
import { reorderActive } from "./reorder";

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Leave customise mode (Done keeps the changes, Cancel puts the page back), focus back on its Customise button. */
function finish(cancel: boolean) {
	const page = useCustomise.getState().page;
	if (!page) return;
	leave(cancel);
	announce(cancel ? `${capital(CUSTOMISE_NAMES[page])} put back as it was` : `${capital(CUSTOMISE_NAMES[page])} saved`);
	requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-customise="${page}"]`)?.focus());
}

/** Reset the page's layout to the default, with Undo in the toast. */
function reset(page: CustomisePage) {
	const before = takePart(page);
	if (page === "overview") setOverviewWidgets(defaultOverview());
	else setSections(page, null);
	toast(`${capital(CUSTOMISE_NAMES[page])} reset to default`, {
		action: { label: "Undo", run: () => useLayout.setState(before) },
	});
}

/**
 * Overview widgets that can be put back: those of the default Overview that aren't on it now.
 * The widget gallery (every type, with its options) replaces this.
 */
function AddWidget() {
	const widgets = useOverviewWidgets();
	const missing = DEFAULT_OVERVIEW.filter((d) => !widgets.some((w) => w.type === d.type));
	if (!missing.length) return null;
	const add = (type: WidgetType) => {
		const widget = DEFAULT_OVERVIEW.find((d) => d.type === type);
		const now = useLayout.getState().overview;
		if (!widget || now.length >= MAX_WIDGETS) return;
		setOverviewWidgets([...now, { ...widget, options: { ...widget.options } }]);
		announce(`Added ${WIDGET_LABELS[type]} at the end of the page`);
		focusItem(widget.id);
	};
	return (
		<Menu
			plain
			label="Add widget"
			trigger={
				<>
					<Plus aria-hidden className="size-4" />
					Add widget
				</>
			}
			buttonProps={{ "data-tip": undefined }}
			items={missing.map((d) => ({ label: WIDGET_LABELS[d.type], onSelect: () => add(d.type) }))}
			className="inline-flex h-9 items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-semibold whitespace-nowrap text-fg transition-colors hover:border-fg hover:bg-surface-2 aria-expanded:bg-surface-2"
		/>
	);
}

/**
 * The bar over a page's items in customise mode (each editor draws it first): what's being
 * customised, Add widget (the Overview), Reset to default, Cancel and Done. It stays in view as the
 * page scrolls, and the page keeps what has focus clear of it (WCAG 2.4.11). Esc is Done. A new
 * session ends customise mode, keeping the changes (the app shell ends it on another page).
 */
export function CustomiseBar() {
	const page = useCustomise((s) => s.page);
	const status = useAuth((s) => s.status);
	const session = useAuth((s) => s.session);
	const barRef = useRef<HTMLElement>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);
	const headingId = useId();

	const began = useRef({ status, session });
	useEffect(() => {
		if (status !== began.current.status || session !== began.current.session) endCustomise();
	}, [status, session]);

	useEffect(() => {
		if (!page) return;
		headingRef.current?.focus({ preventScroll: true });
		announce(
			page === "overview"
				? "Move a widget by dragging its header, from its options menu, or with Alt and the arrow keys. Choose Done or press Escape when you're finished."
				: "Move a section by dragging its header, from its options menu, or with Alt and the arrow keys. Choose Done or press Escape when you're finished.",
		);
	}, [page]);

	// In the capture phase, ahead of the app's shortcuts: Esc here must not also leave full screen.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || e.repeat || reorderActive() || isTypingTarget(e.target)) return;
			// A menu, dialog or sheet open takes Esc first.
			if (document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return;
			e.preventDefault();
			finish(false);
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);

	// Focus moving down the page stops below the bar, not under it; toasts keep clear of it too
	// (`data-customising`, styles/index.css).
	useLayoutEffect(() => {
		const bar = barRef.current;
		const main = bar?.closest<HTMLElement>("main");
		if (!bar || !main) return;
		const fit = () => (main.style.scrollPaddingTop = `${bar.offsetHeight + 16}px`);
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(bar);
		document.documentElement.dataset.customising = "";
		return () => {
			observer.disconnect();
			main.style.scrollPaddingTop = "";
			delete document.documentElement.dataset.customising;
		};
	}, []);

	if (!page) return null;
	return (
		<section
			ref={barRef}
			aria-labelledby={headingId}
			data-customise-bar
			className="sticky top-2 z-30 mb-6 rounded-2xl border border-line-strong bg-surface shadow-card"
		>
			<div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
				<div className="min-w-0 flex-1 basis-56">
					<h2 ref={headingRef} id={headingId} tabIndex={-1} className="font-bold outline-none">
						Customising {CUSTOMISE_NAMES[page]}
					</h2>
					<p className="hidden text-sm text-muted sm:block">
						Drag a header, or use its options. Changes are saved as you go.
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{page === "overview" ? <AddWidget /> : null}
					<Button
						variant="ghost"
						size="sm"
						icon={<RotateCcw aria-hidden className="size-4" />}
						onClick={() => reset(page)}
					>
						Reset to default
					</Button>
					<Button variant="outline" size="sm" onClick={() => finish(true)}>
						Cancel
					</Button>
					<Button
						size="sm"
						icon={<Check aria-hidden className="size-4" />}
						onClick={() => finish(false)}
						aria-keyshortcuts="Escape"
						data-tip="Done"
					>
						Done
					</Button>
				</div>
			</div>
		</section>
	);
}
