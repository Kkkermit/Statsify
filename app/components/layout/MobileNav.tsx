import { LogIn, LogOut, MoreHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Link, useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { useClosesOnBack, useMediaQuery } from "../../lib/hooks";
import { useNavPrefs } from "../../settings/layout";
import { signOut, useAuth } from "../../spotify/auth";
import { useSignIn } from "../../spotify/useSignIn";
import { IconButton } from "../ui/Button";
import { Presence } from "../ui/Presence";
import { arrangeNav, NAV } from "./nav";
import { MobilePins } from "./SidebarPins";
import { useSection } from "./useSection";

const FOCUSABLE = "a[href], button:not([disabled])";
/** A press where the tabs were, this soon after More, was meant for the tabs: Sign out now covers them. */
const TOO_SOON_MS = 500;
const SLIDE = "transition duration-280 ease-[cubic-bezier(0.25,0.15,0.3,1)]";

/** The phone's tab bar, with a "More" sheet for everything that isn't a tab. In a `low:` window More is all there is. */
export function MobileNav() {
	const location = useLocation();
	// Going anywhere else (a link, Back, a shortcut) closes the sheet.
	const [openOn, setOpenOn] = useState<string | null>(null);
	const open = openOn === location.pathname;
	// For good: it mustn't open by itself when that page comes back.
	if (openOn !== null && !open) setOpenOn(null);
	const moreRef = useRef<HTMLButtonElement>(null);
	const sheetRef = useRef<HTMLDivElement>(null);
	const status = useAuth((s) => s.status);
	const signIn = useSignIn();
	const { order, hidden, tabs: tabPaths } = useNavPrefs();
	const tabs = tabPaths.flatMap((to) => NAV.filter((n) => n.to === to));
	const low = useMediaQuery("(max-height: 19.99rem)");
	const inTabs = (to: string) => !low && tabPaths.includes(to);
	const more = arrangeNav(order, low ? hidden.filter((to) => !tabPaths.includes(to)) : hidden).filter((n) => !inTabs(n.to));
	const section = useSection();
	const moreActive = more.some((n) => n.to === section.to);

	const dismiss = () => {
		setOpenOn(null);
		moreRef.current?.focus();
	};
	useClosesOnBack(open, dismiss);

	const openedAt = useRef(0);
	const ignoreHastyTap = (e: MouseEvent) => {
		const tabs = moreRef.current?.getBoundingClientRect();
		// A press by keyboard (`detail` 0) has no place.
		if (!tabs || !e.detail || e.timeStamp - openedAt.current > TOO_SOON_MS) return;
		if (e.clientY <= tabs.top || e.clientY >= tabs.bottom) return;
		e.preventDefault();
		e.stopPropagation();
	};

	useEffect(() => {
		if (!open) return;
		sheetRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key !== "Escape") return;
			setOpenOn(null);
			moreRef.current?.focus();
		};
		// Turned on its side, a phone or tablet can be wide enough for the sidebar, which hides the sheet and its button.
		const wide = window.matchMedia("(min-width: 48rem)");
		const onWide = () => {
			if (!wide.matches) return;
			setOpenOn(null);
			document.getElementById("main")?.focus({ preventScroll: true });
		};
		window.addEventListener("keydown", onKey);
		wide.addEventListener("change", onWide);
		return () => {
			window.removeEventListener("keydown", onKey);
			wide.removeEventListener("change", onWide);
		};
	}, [open]);

	const trapTab = (e: KeyboardEvent) => {
		if (e.key !== "Tab" || !sheetRef.current) return;
		const items = Array.from(sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
		const first = items[0];
		const last = items[items.length - 1];
		if (e.shiftKey && document.activeElement === first) {
			e.preventDefault();
			last?.focus();
		} else if (!e.shiftKey && document.activeElement === last) {
			e.preventDefault();
			first?.focus();
		}
	};

	return (
		<>
			<nav aria-label="Main" className="chrome relative z-40 border-t border-line pb-[env(safe-area-inset-bottom)] low:absolute low:right-0 low:bottom-0 low:w-14 low:border-0 low:bg-transparent low:backdrop-filter-none md:hidden">
				<ul className="grid grid-cols-5 low:block">
					{tabs.map(({ to, label, icon: Icon, tab, badge: Badge }) => (
						<li key={to} className="low:hidden">
							<Link
								to={to}
								aria-current={section.current(to)}
								className={cn("relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors short:h-12 short:gap-0.5", section.to === to ? "text-fg" : "text-subtle")}
							>
								<Icon aria-hidden className={cn("size-5", section.to === to && "text-accent-text")} />
								{tab ?? label.split(" ")[0]}
								{Badge ? <Badge compact /> : null}
							</Link>
						</li>
					))}
					<li>
						<button
							ref={moreRef}
							type="button"
							aria-expanded={open}
							aria-controls="more-sheet"
							onClick={(e) => {
								openedAt.current = e.timeStamp;
								setOpenOn(open ? null : location.pathname);
							}}
							className={cn("flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-semibold short:h-12 short:gap-0.5", moreActive || open ? "text-fg" : "text-subtle")}
						>
							<MoreHorizontal aria-hidden className={cn("size-5", moreActive && "text-accent-text")} />
							More
						</button>
					</li>
				</ul>
			</nav>
			<Presence items={open ? ["sheet"] : []} keyOf={String}>
				{(_, leaving) => (
					<>
						<div
							aria-hidden
							className={cn("fixed inset-0 z-40 bg-black/50 md:hidden starting:opacity-0", SLIDE, leaving.inert && "opacity-0")}
							onClickCapture={ignoreHastyTap}
							onClick={dismiss}
						/>
						<div
							ref={sheetRef}
							id="more-sheet"
							role="dialog"
							aria-modal="true"
							aria-label="More"
							onKeyDown={trapTab}
							onClickCapture={ignoreHastyTap}
							// Never taller than the screen: a phone on its side is 320 px high.
							className={cn(
								"fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-1rem)] flex-col rounded-t-3xl border-t border-line-strong bg-surface pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:hidden starting:translate-y-full leaving:translate-y-full",
								SLIDE,
							)}
							{...leaving}
						>
							<div className="mb-2 flex shrink-0 items-center justify-between px-4">
								<p className="text-lg font-bold">More</p>
								<IconButton label="Close" aria-keyshortcuts="Escape" onClick={dismiss}>
									<X aria-hidden className="size-5" />
								</IconButton>
							</div>
							{/* Padding for the first and last links' focus rings. */}
							<div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-1">
								<MobilePins onNavigate={() => setOpenOn(null)} />
								<ul className="space-y-1">
									{more.map(({ to, label, icon: Icon, badge: Badge }) => (
										<li key={to}>
											<Link
												to={to}
												aria-current={section.current(to)}
												onClick={() => setOpenOn(null)}
												className={cn("flex h-12 items-center gap-3 rounded-xl px-3 font-semibold", section.to === to ? "bg-surface-2 text-fg" : "text-muted")}
											>
												<Icon aria-hidden className="size-5" />
												{label}
												{Badge ? <Badge compact={false} /> : null}
											</Link>
										</li>
									))}
									<li>
										{status === "signed-in" ? (
											<button type="button" onClick={() => signOut()} className="flex h-12 w-full items-center gap-3 rounded-xl px-3 font-semibold text-muted">
												<LogOut aria-hidden className="size-5" /> Sign out
											</button>
										) : (
											<button
												type="button"
												onClick={() => {
													setOpenOn(null);
													signIn();
												}}
												className="flex h-12 w-full items-center gap-3 rounded-xl px-3 font-semibold text-accent-text"
											>
												<LogIn aria-hidden className="size-5" /> Use my Spotify account
											</button>
										)}
									</li>
									{low && status === "demo" ? (
										<li>
											<button type="button" onClick={() => signOut()} className="flex h-12 w-full items-center gap-3 rounded-xl px-3 font-semibold text-muted">
												<LogOut aria-hidden className="size-5" /> Leave demo
											</button>
										</li>
									) : null}
								</ul>
							</div>
						</div>
					</>
				)}
			</Presence>
		</>
	);
}
