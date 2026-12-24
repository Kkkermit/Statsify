import { LayoutDashboard } from "lucide-react";
import { useEffect, useId, useRef, type RefObject } from "react";
import { useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { announce } from "../../lib/notify";
import type { StartPath } from "../../settings/layout";
import { useShelf } from "../../library/shelf";
import { HOME, setStart, START_PATHS, useStart } from "../../settings/start";
import { defaultNav, setNavPrefs, useCheckedNav } from "../../settings/pageOptions";
import { loadCustomise, startCustomise } from "../customise/customiseStore";
import { ReorderList } from "../customise/ReorderList";
import { moveItem } from "../customise/reorder";
import { arrangeNav, NAV } from "../layout/nav";
import { ButtonLink } from "../ui/Button";
import { Select } from "../ui/Controls";
import { SettingRow, SettingsGroup } from "./SettingsLayout";

const GROUPS = ["Stats", "Music", "App"] as const;
const ORDINALS = ["First", "Second", "Third", "Fourth"];
const KIND_NAMES = { playlist: "Playlist", album: "Album", artist: "Artist", folder: "Folder" } as const;

/** The pages Statsify can open on, named as in the sidebar (only those this version has). */
const START_OPTIONS = START_PATHS.flatMap((path) => {
	const item = NAV.find((n) => n.to === (path === "/top/tracks" ? "/top" : path));
	return item ? [{ value: path as string, label: item.label }] : [];
});

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const prefetchCustomise = () => void loadCustomise().catch(() => undefined);

const resetLink = "text-xs font-semibold text-accent-text hover:underline";

/**
 * A Reset button goes once there's nothing left to reset: focus moves to the name of what it reset
 * rather than falling to the page's body (WCAG 2.4.3), and the reset is said.
 */
function afterReset(label: RefObject<HTMLElement | null>, message: string) {
	announce(message);
	requestAnimationFrame(() => label.current?.focus());
}

/** Settings › Layout: the Overview, the page Statsify opens on, the sidebar's pages and the phone's tabs. */
export function LayoutSettings() {
	const chosen = useStart();
	const { account, folders } = useShelf();
	// Another account's item opens the Overview here and stays chosen for that account (startPage.ts):
	// say where this one opens, and never the name of someone else's playlist. A folder is called what
	// it's called now, and one deleted since is no start page any more.
	const folder = chosen.kind === "folder" ? folders.find((f) => f.id === chosen.id) : undefined;
	const start =
		chosen.kind === "page"
			? chosen
			: chosen.account !== account || (chosen.kind === "folder" && !folder)
				? HOME
				: { ...chosen, name: folder?.name ?? chosen.name };
	const nav = useCheckedNav();
	const { hash } = useLocation();
	const sidebarId = useId();
	const tabsId = useId();
	const sidebarRef = useRef<HTMLParagraphElement>(null);
	const tabsRef = useRef<HTMLParagraphElement>(null);
	const defaults = defaultNav();

	// Linked to (`/settings#layout`, "Choose another" when a start page has gone): once the page has
	// settled on its heading, bring this group into view and put focus on its heading.
	useEffect(() => {
		if (hash !== "#layout") return;
		const id = window.setTimeout(() => {
			const heading = document.querySelector<HTMLElement>("#layout h2");
			heading?.focus({ preventScroll: true });
			heading?.scrollIntoView({ block: "start" });
		}, 200);
		return () => window.clearTimeout(id);
	}, [hash]);

	const startValue = start.kind === "page" ? start.path : "item";
	const startOptions =
		start.kind === "page"
			? START_OPTIONS
			: [...START_OPTIONS, { value: "item", label: `${KIND_NAMES[start.kind]}: ${start.name}` }];

	const toggle = (to: string, show: boolean) =>
		setNavPrefs({ hidden: show ? nav.hidden.filter((h) => h !== to) : [...nav.hidden, to] });
	/** Move a page within its group: the other groups keep their places in the order. */
	const moveWithin = (group: string[], key: string, index: number) => {
		const next = moveItem(group, group.indexOf(key), index);
		let i = 0;
		setNavPrefs({ order: nav.order.map((p) => (group.includes(p) ? next[i++] : p)) });
	};
	/** Put a page on a tab: one already on another tab swaps places with it. */
	const setTab = (index: number, to: string) => {
		const tabs = [...nav.tabs];
		const was = tabs.indexOf(to);
		if (was >= 0) tabs[was] = tabs[index];
		tabs[index] = to;
		setNavPrefs({ tabs });
	};
	const arranged = arrangeNav(nav.order, []);

	return (
		<SettingsGroup id="layout" title="Layout" description="What goes where, kept on this device.">
			<SettingRow
				label="Overview"
				description="Put its widgets in another order, change their width, add or remove them."
			>
				<ButtonLink
					to="/"
					// The Overview opens in customise mode (the code for it is fetched as the pointer or focus arrives).
					onPointerEnter={prefetchCustomise}
					onFocus={prefetchCustomise}
					onClick={() => startCustomise("overview", "/")}
					variant="outline"
					size="sm"
					icon={<LayoutDashboard aria-hidden className="size-4" />}
				>
					Customise Overview
				</ButtonLink>
			</SettingRow>
			<SettingRow
				label="Open on"
				description="The page Statsify shows when it starts. A playlist, album, artist or folder can be chosen from its menu: Open Statsify here."
			>
				<Select
					label="Open on"
					value={startValue}
					options={startOptions}
					onChange={(value) => {
						if (value !== "item") setStart({ kind: "page", path: value as StartPath });
					}}
				/>
			</SettingRow>
			<div className="@container py-4">
				<div className="flex items-baseline justify-between gap-3">
					<p ref={sidebarRef} id={sidebarId} tabIndex={-1} className="font-medium">
						Sidebar
					</p>
					{!same(nav.order, defaults.order) || nav.hidden.length ? (
						<button
							type="button"
							className={resetLink}
							onClick={() => {
								setNavPrefs({ order: defaults.order, hidden: [] });
								afterReset(sidebarRef, "Sidebar reset to default");
							}}
						>
							Reset sidebar
						</button>
					) : null}
				</div>
				<p className="mt-0.5 text-sm text-muted">
					Order the pages within each group, and hide those you don't use (they're still a link or a shortcut away).
					Settings always stays.
				</p>
				{/* Side by side once each group has room for its pages' names, whatever the interface size. */}
				<div className="mt-3 grid grid-cols-1 gap-4 @min-[52rem]:grid-cols-3">
					{GROUPS.map((group) => {
						const items = arranged.filter((n) => n.group === group);
						const keys = items.map((n) => n.to);
						return (
							<div key={group} className="min-w-0">
								<p className="eyebrow mb-2">{group}</p>
								<ReorderList
									label={`${group} pages`}
									onMove={(key, index) => moveWithin(keys, key, index)}
									items={items.map(({ to, label, icon: Icon }) => {
										const shown = !nav.hidden.includes(to);
										return {
											key: to,
											label,
											icon: <Icon />,
											extra:
												to === "/settings" ? null : (
													<button
														type="button"
														role="switch"
														aria-checked={shown}
														aria-label={`Show ${label}`}
														data-tip="Show in the sidebar"
														onClick={() => toggle(to, !shown)}
														className={cn(
															"relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors duration-200",
															shown ? "border-transparent bg-accent" : "border-line-strong bg-surface-3",
														)}
													>
														<span
															aria-hidden
															className={cn(
																"inline-block size-4 rounded-full shadow transition-transform duration-200",
																shown ? "translate-x-5 bg-accent-ink" : "translate-x-1 bg-fg",
															)}
														/>
													</button>
												),
										};
									})}
								/>
							</div>
						);
					})}
				</div>
			</div>
			<div className="@container py-4">
				<div className="flex items-baseline justify-between gap-3">
					<p ref={tabsRef} id={tabsId} tabIndex={-1} className="font-medium">
						Phone tabs
					</p>
					{!same(nav.tabs, defaults.tabs) ? (
						<button
							type="button"
							className={resetLink}
							onClick={() => {
								setNavPrefs({ tabs: defaults.tabs });
								afterReset(tabsRef, "Phone tabs reset to default");
							}}
						>
							Reset tabs
						</button>
					) : null}
				</div>
				<p className="mt-0.5 text-sm text-muted">
					The four tabs along the bottom on a phone. Everything else is under More.
				</p>
				<div
					role="group"
					aria-labelledby={tabsId}
					className="mt-3 grid grid-cols-1 gap-3 @sm:grid-cols-2 @2xl:grid-cols-4"
				>
					{nav.tabs.map((to, i) => (
						<div key={i} className="min-w-0">
							<p aria-hidden className="mb-1.5 text-xs font-semibold text-muted">
								{ORDINALS[i]} tab
							</p>
							<Select
								label={`${ORDINALS[i]} tab`}
								value={to}
								options={NAV.map((n) => ({ value: n.to, label: n.label }))}
								onChange={(next) => setTab(i, next)}
								className="w-full"
							/>
						</div>
					))}
				</div>
			</div>
		</SettingsGroup>
	);
}
