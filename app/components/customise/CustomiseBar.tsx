import { Check, RotateCcw } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { isTypingTarget } from "../../lib/hooks";
import { announce, toast } from "../../lib/notify";
import { defaultOverview, setOverviewWidgets, useLayout } from "../../settings/layout";
import { sanitizeSections, setSections } from "../../settings/pageOptions";
import { Button } from "../ui/Button";
import { ALT_KEY_NAME } from "../ui/tips";
import { useAuth } from "../../spotify/auth";
import { endCustomise, useCustomise, type CustomisePage } from "./customiseStore";
import { CUSTOMISE_NAMES, leave, noteLayout, offerUndo } from "./editing";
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
	const putBack = noteLayout(page);
	const name = capital(CUSTOMISE_NAMES[page]);
	const isDefault =
		page === "overview"
			? JSON.stringify(useLayout.getState().overview) === JSON.stringify(defaultOverview())
			: !sanitizeSections(useLayout.getState().sections)[page];
	// Pressed twice, say: an Undo here would put back the default, in place of the first press's.
	if (isDefault) return void toast(`${name}: already the default layout`);
	if (page === "overview") setOverviewWidgets(defaultOverview());
	else setSections(page, null);
	offerUndo(`${name} reset to default`, putBack);
}

/**
 * The bar over a page's items in customise mode (each editor draws it first): what's being
 * customised, Add widget (`add`: the Overview's gallery, components/widgets/AddWidget.tsx), Reset to
 * default, Cancel and Done. It stays in view as the page scrolls, and the page keeps what has focus
 * clear of it (WCAG 2.4.11). Esc is Done. A new session ends customise mode, keeping the changes (the
 * app shell ends it on another page).
 */
export function CustomiseBar({ add }: { add?: ReactNode }) {
	const page = useCustomise((s) => s.page);
	const barRef = useRef<HTMLElement>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);
	const headingId = useId();

	// Told by the store itself: a sign-out takes the whole app away with this bar in it, before an
	// effect of its own could run, and the next session would open on a page being customised.
	useEffect(
		() =>
			useAuth.subscribe((now, before) => {
				if (now.status !== before.status || now.session !== before.session) endCustomise();
			}),
		[],
	);

	useEffect(() => {
		if (!page) return;
		headingRef.current?.focus({ preventScroll: true });
		// On Insights the bar comes after the summary, below the window's edge on a phone: brought into
		// view, or choosing Customise would seem to do nothing.
		const bar = barRef.current;
		const view = bar?.closest("main")?.getBoundingClientRect();
		if (bar && view && bar.getBoundingClientRect().bottom > view.bottom) bar.scrollIntoView({ block: "start" });
		announce(
			page === "overview"
				? `Move a widget by dragging its header, from its options menu, or with ${ALT_KEY_NAME} and the arrow keys. Choose Done or press Escape when you're finished.`
				: `Move a section by dragging its header, from its options menu, or with ${ALT_KEY_NAME} and the arrow keys. Choose Done or press Escape when you're finished.`,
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
	// (`data-customising`, styles/index.css). In a short window (a phone on its side, 200 % zoom)
	// the bar scrolls with the page instead: stuck to the top it would cover half of what's left.
	useLayoutEffect(() => {
		const bar = barRef.current;
		const main = bar?.closest<HTMLElement>("main");
		if (!bar || !main) return;
		const fit = () =>
			(main.style.scrollPaddingTop = getComputedStyle(bar).position === "sticky" ? `${bar.offsetHeight + 16}px` : "");
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(bar);
		window.addEventListener("resize", fit);
		document.documentElement.dataset.customising = "";
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", fit);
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
			className="sticky top-2 z-30 mb-6 rounded-2xl border border-line-strong bg-surface shadow-card short:static"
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
					{add}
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
