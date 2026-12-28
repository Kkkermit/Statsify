import { LogIn, LogOut, MoreHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { NavLink, useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { prefetchOnIntent } from "../../routes";
import { useNavPrefs } from "../../settings/layout";
import { signOut, useAuth } from "../../spotify/auth";
import { useSignIn } from "../../spotify/useSignIn";
import { Presence } from "../ui/Presence";
import { arrangeNav, NAV, type NavItem } from "./nav";
import { MobilePins } from "./SidebarPins";

const FOCUSABLE = "a[href], button:not([disabled])";
/** The longest a double tap takes: a second press on More within it is part of the one that opened the sheet. */
const DOUBLE_TAP_MS = 500;
/** How the More sheet and the shade behind it come and go. */
const SLIDE = "transition duration-280 ease-[cubic-bezier(0.25,0.15,0.3,1)]";

/** Whether the page on screen is one of this link's (as NavLink decides it). */
const isAt = (pathname: string, { to, end }: NavItem) => pathname === to || (!end && pathname.startsWith(`${to}/`));

/** Phone tab bar with a "More" sheet for the remaining destinations. */
export function MobileNav() {
	const location = useLocation();
	// The page the sheet was opened on: going anywhere else (a link, Back, a shortcut) closes it.
	const [openOn, setOpenOn] = useState<string | null>(null);
	const open = openOn === location.pathname;
	// Closed for good, that is: it mustn't open by itself when that page comes back.
	if (openOn !== null && !open) setOpenOn(null);
	const moreRef = useRef<HTMLButtonElement>(null);
	const sheetRef = useRef<HTMLDivElement>(null);
	const status = useAuth((s) => s.status);
	const signIn = useSignIn();
	// The four tabs chosen in Settings › Layout; More holds the rest, in the sidebar's order.
	const { order, hidden, tabs: tabPaths } = useNavPrefs();
	const tabs = tabPaths.flatMap((to) => NAV.filter((n) => n.to === to));
	const more = arrangeNav(order, hidden).filter((n) => !tabPaths.includes(n.to));
	const moreActive = more.some((n) => isAt(location.pathname, n));

	const dismiss = () => {
		setOpenOn(null);
		moreRef.current?.focus();
	};

	/**
	 * The second press of a double tap on More: the sheet has slid under the finger by then (or its
	 * scrim has), and would close, or open whatever is there.
	 */
	const openedAt = useRef(0);
	const ignoreSecondTap = (e: MouseEvent) => {
		const more = moreRef.current?.getBoundingClientRect();
		// A press by keyboard (`detail` 0) has no place.
		if (!more || !e.detail || e.timeStamp - openedAt.current > DOUBLE_TAP_MS) return;
		if (e.clientX <= more.left || e.clientX >= more.right || e.clientY <= more.top || e.clientY >= more.bottom) return;
		e.preventDefault();
		e.stopPropagation();
	};

	// Focus moves into the sheet when it opens, and Esc puts it back on "More".
	useEffect(() => {
		if (!open) return;
		sheetRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key !== "Escape") return;
			setOpenOn(null);
			moreRef.current?.focus();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	// Tab stays inside the open sheet, as in any modal dialog.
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
			<nav aria-label="Main" className="chrome relative z-40 border-t border-line pb-[env(safe-area-inset-bottom)] md:hidden">
				<ul className="grid grid-cols-5">
					{tabs.map(({ to, label, icon: Icon, end, tab, badge: Badge }) => (
						<li key={to}>
							<NavLink
								to={to}
								end={end}
								{...prefetchOnIntent(to)}
								className={({ isActive }) =>
									cn("relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors short:h-12 short:gap-0.5", isActive ? "text-fg" : "text-subtle")
								}
							>
								{({ isActive }) => (
									<>
										<Icon aria-hidden className={cn("size-5", isActive && "text-accent-text")} />
										{tab ?? label.split(" ")[0]}
										{Badge ? <Badge compact /> : null}
									</>
								)}
							</NavLink>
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
							onClickCapture={ignoreSecondTap}
							onClick={dismiss}
						/>
						<div
							ref={sheetRef}
							id="more-sheet"
							role="dialog"
							aria-modal="true"
							aria-label="More"
							onKeyDown={trapTab}
							onClickCapture={ignoreSecondTap}
							// Never taller than the screen (a phone on its side is 320 px high): the list
							// scrolls under a header that keeps Close in reach.
							className={cn(
								"fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-1rem)] flex-col rounded-t-3xl border-t border-line-strong bg-surface pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:hidden starting:translate-y-full leaving:translate-y-full",
								SLIDE,
							)}
							{...leaving}
						>
							<div className="mb-2 flex shrink-0 items-center justify-between px-4">
								<p className="text-lg font-bold">More</p>
								<button type="button" aria-label="Close" data-tip="Close" aria-keyshortcuts="Escape" onClick={dismiss} className="grid size-10 place-items-center rounded-full text-muted hover:bg-surface-2">
									<X aria-hidden className="size-5" />
								</button>
							</div>
							{/* Room above and below the first and last links for their focus rings. */}
							<div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-1">
								<MobilePins onNavigate={() => setOpenOn(null)} />
								<ul className="space-y-1">
									{more.map(({ to, label, icon: Icon, badge: Badge }) => (
										<li key={to}>
											<NavLink
												to={to}
												{...prefetchOnIntent(to)}
												onClick={() => setOpenOn(null)}
												className={({ isActive }) => cn("flex h-12 items-center gap-3 rounded-xl px-3 font-semibold", isActive ? "bg-surface-2 text-fg" : "text-muted")}
											>
												<Icon aria-hidden className="size-5" />
												{label}
												{Badge ? <Badge compact={false} /> : null}
											</NavLink>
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
								</ul>
							</div>
						</div>
					</>
				)}
			</Presence>
		</>
	);
}
