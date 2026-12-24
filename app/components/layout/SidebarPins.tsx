import { ArrowDown, ArrowUp, ChevronRight, Folder as FolderIcon, House, ListMusic, MoreHorizontal, PinOff } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { useShelf, type Folder, type PinRef, type PlaylistLabel } from "../../library/shelf";
import { announce, toast } from "../../lib/notify";
import { appStorage } from "../../lib/storage";
import { prefetchOnIntent } from "../../routes";
import { useReducedMotion } from "../../settings/apply";
import { record, setLayout, useLayout } from "../../settings/layout";
import { useReorder } from "../customise/useReorder";
import { Artwork } from "../media/Artwork";
import { Menu } from "../ui/Menu";
import { ALT_KEY_NAME } from "../ui/tips";
import { sideLinkTone } from "./nav";

const ROW = "group/pin relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors duration-150";
const OPEN_KEY = "ss.sidebar-open-folders";

function readOpen(): string[] {
	try {
		const v = JSON.parse(appStorage.getItem(OPEN_KEY) ?? "[]") as unknown;
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
	} catch {
		return [];
	}
}

/**
 * A sidebar row's name: read out always, shown only in the expanded sidebar, and cut short with an
 * ellipsis there. An inner box does the cutting: `truncate` next to `lg:not-sr-only` loses to it
 * (it restores normal wrapping), and a long name would then wrap out of its row.
 */
export function SideLabel({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
	return (
		<span className={cn("sr-only", !collapsed && "lg:not-sr-only lg:min-w-0 lg:flex-1")}>
			<span className="block truncate">{children}</span>
		</span>
	);
}

function Thumb({ label, className }: { label?: PlaylistLabel; className?: string }) {
	return label?.image ? (
		<Artwork images={[{ url: label.image, width: null, height: null }]} size={32} alt="" className={cn("size-6 shrink-0 rounded-md", className)} />
	) : (
		<span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-md bg-surface-3 text-muted", className)}>
			<ListMusic className="size-3.5" />
		</span>
	);
}

/** Where a pin sits in the list, and how to move or unpin it. */
interface PinActions {
	index: number;
	count: number;
	onMove: (by: -1 | 1) => void;
	onUnpin: () => void;
	/** Whether Statsify opens on this pin, and a way to make it (or stop it) do so. */
	start: boolean;
	onStart: () => void;
}

/**
 * A pin's ⋯ menu: Move up, Move down, Open Statsify here and Unpin. Reordering by dragging needs a
 * way that takes single clicks or taps too (WCAG 2.5.7), and touch has no drag here at all. Shown
 * on hover or keyboard focus in the expanded sidebar, and always on touch screens, which have no
 * hover.
 */
function PinMenu({ name, actions, collapsed }: { name: string; actions: PinActions; collapsed: boolean }) {
	return (
		<Menu
			plain
			label={`Options for ${name}`}
			trigger={<MoreHorizontal aria-hidden className="size-4" />}
			items={[
				{ label: "Move up", icon: <ArrowUp />, onSelect: () => actions.onMove(-1), disabled: actions.index === 0 },
				{ label: "Move down", icon: <ArrowDown />, onSelect: () => actions.onMove(1), disabled: actions.index === actions.count - 1 },
				{ label: actions.start ? "Stop opening Statsify here" : "Open Statsify here", icon: <House />, onSelect: actions.onStart },
				{ label: "Unpin", icon: <PinOff />, onSelect: actions.onUnpin },
			]}
			className={cn(
				"absolute top-1/2 right-1.5 hidden size-7 -translate-y-1/2 place-items-center rounded-lg text-muted opacity-0 transition-opacity group-hover/pin:opacity-100 hover:bg-surface-3 hover:text-fg focus-visible:opacity-100 aria-expanded:bg-surface-3 aria-expanded:text-fg aria-expanded:opacity-100 [@media(hover:none)]:opacity-100",
				!collapsed && "lg:grid",
			)}
		/>
	);
}

function PlaylistLink({ id, label, collapsed, nested, reorderable }: { id: string; label?: PlaylistLabel; collapsed: boolean; nested?: boolean; reorderable?: boolean }) {
	const name = label?.name ?? "Playlist";
	return (
		<NavLink
			to={`/playlist/${id}`}
			{...prefetchOnIntent("/playlist/")}
			data-tip={collapsed ? name : undefined}
			// Alt + arrow chips next to a playlist's name would read like a way to open it.
			data-tip-keys=""
			data-tip-side="right"
			aria-describedby={reorderable ? "pin-reorder-hint" : undefined}
			aria-keyshortcuts={reorderable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
			className={({ isActive }) =>
				cn(ROW, "justify-center", !collapsed && "lg:justify-start lg:pr-9", nested && !collapsed && "lg:h-9 lg:pl-9", sideLinkTone(isActive))
			}
		>
			<Thumb label={label} className={nested ? "lg:size-5" : undefined} />
			<SideLabel collapsed={collapsed}>{name}</SideLabel>
		</NavLink>
	);
}

function FolderRow({
	folder,
	labels,
	collapsed,
	open,
	onToggle,
	actions,
	itemProps,
	className,
}: {
	folder: Folder;
	labels: Record<string, PlaylistLabel>;
	collapsed: boolean;
	open: boolean;
	onToggle: () => void;
	actions: PinActions;
	itemProps: Record<string, unknown>;
	className?: string;
}) {
	const location = useLocation();
	const active = location.pathname === "/library" && new URLSearchParams(location.search).get("folder") === folder.id;
	const listId = `pinned-folder-${folder.id}`;
	return (
		<li className={className} {...itemProps}>
			<div className="group/pin relative">
				{/* A plain Link: NavLink would call every folder the current page anywhere on /library. */}
				<Link
					to={`/library?folder=${encodeURIComponent(folder.id)}`}
					{...prefetchOnIntent("/library")}
					data-tip={collapsed ? folder.name : undefined}
					data-tip-keys=""
					data-tip-side="right"
					aria-current={active ? "page" : undefined}
					aria-describedby="pin-reorder-hint"
					aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
					className={cn(ROW, "justify-center", !collapsed && "lg:justify-start lg:pr-16", sideLinkTone(active))}
				>
					<span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
						<FolderIcon className="size-3.5" />
					</span>
					<SideLabel collapsed={collapsed}>{folder.name}</SideLabel>
				</Link>
				{folder.playlists.length ? (
					<button
						type="button"
						aria-expanded={open}
						aria-controls={listId}
						aria-label={`${open ? "Hide" : "Show"} playlists in ${folder.name}`}
						data-tip={open ? "Hide playlists" : "Show playlists"}
						onClick={onToggle}
						className={cn("absolute top-1/2 right-9 hidden size-7 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-fg", !collapsed && "lg:grid")}
					>
						<ChevronRight aria-hidden className={cn("size-4 transition-transform duration-200", open && "rotate-90")} />
					</button>
				) : null}
				<PinMenu name={folder.name} actions={actions} collapsed={collapsed} />
			</div>
			{open && !collapsed ? (
				<ul id={listId} aria-label={folder.name} className="hidden space-y-0.5 lg:block">
					{folder.playlists.map((id) => (
						<li key={id}>
							<PlaylistLink id={id} label={labels[id]} collapsed={collapsed} nested />
						</li>
					))}
				</ul>
			) : null}
		</li>
	);
}

const pinKey = (pin: PinRef) => `${pin.kind}:${pin.id}`;

/** The sidebar's Pinned section: up to four playlists or folders (folders open to show theirs). */
export function SidebarPins({ collapsed }: { collapsed: boolean }) {
	const shelf = useShelf();
	const [openFolders, setOpenFolders] = useState<string[]>(readOpen);
	const listRef = useRef<HTMLUListElement>(null);
	const nameOf = (pin: PinRef) => (pin.kind === "folder" ? (shelf.folders.find((f) => f.id === pin.id)?.name ?? "folder") : (shelf.labels[pin.id]?.name ?? "playlist"));
	const keys = shelf.pins.map(pinKey);
	const pinOf = (key: string) => shelf.pins[keys.indexOf(key)];
	const reorder = useReorder({ listRef, keys, move: (key, index) => shelf.movePinTo(pinOf(key), index), nameOf: (key) => nameOf(pinOf(key)) });
	// Read as stored: only compared with this account's pins (start.ts checks it where it's used).
	const start = record(useLayout((s) => s.start));
	const reduced = useReducedMotion();
	// Pins sit below the main links, out of sight on shorter windows (1366 × 768 included) since the
	// sidebar's scrollbar is hidden: bring a new pin into view so pinning visibly does something.
	const pinCount = shelf.pins.length;
	const seen = useRef({ account: shelf.account, count: pinCount });
	useEffect(() => {
		// Only a pin added just now: not the account's pins appearing once it's known at start-up.
		const added = shelf.account === seen.current.account && pinCount > seen.current.count;
		seen.current = { account: shelf.account, count: pinCount };
		const item = added ? listRef.current?.lastElementChild : null;
		const scroller = item?.closest<HTMLElement>("[data-sidebar-scroll]");
		if (!item || !scroller) return;
		const below = item.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
		if (below > 0) scroller.scrollBy({ top: below + 8, behavior: reduced ? "auto" : "smooth" });
	}, [shelf.account, pinCount, reduced]);
	if (!shelf.account || !shelf.pins.length) return null;
	const dragClass = (pin: PinRef) => reorder.dragging === pinKey(pin) && "rounded-xl bg-surface-2 opacity-80 ring-2 ring-accent/60";
	const account = shelf.account;

	const toggleFolder = (id: string) => {
		const next = openFolders.includes(id) ? openFolders.filter((x) => x !== id) : [...openFolders, id];
		setOpenFolders(next);
		appStorage.setItem(OPEN_KEY, JSON.stringify(next));
	};

	const unpin = (pin: PinRef, index: number) => {
		const nav = listRef.current?.closest("nav");
		const name = nameOf(pin);
		shelf.togglePin(pin);
		announce(`Unpinned ${name}`);
		// The pin (and the menu that unpinned it) is gone: focus the pin that took its place, or
		// the last sidebar link once no pins are left, rather than dropping it on the page.
		requestAnimationFrame(() => {
			const rest = Array.from(listRef.current?.querySelectorAll<HTMLElement>(":scope > li > a, :scope > li > div > a") ?? []);
			(rest[Math.min(index, rest.length - 1)] ?? Array.from(nav?.querySelectorAll<HTMLElement>("ul a") ?? []).at(-1))?.focus();
		});
	};
	const startsHere = (pin: PinRef) => start?.kind === pin.kind && start.id === pin.id && start.account === account;
	/** Open Statsify on this pin from now on, or on the Overview again if it already does. */
	const toggleStart = (pin: PinRef) => {
		const name = nameOf(pin);
		const on = !startsHere(pin);
		// The start page takes the ids Statsify makes and Spotify's: a pin kept from an older version or
		// an edited file can hold another, which would be dropped as it's read back, toast or not.
		if (on && !/^[A-Za-z0-9]{1,64}$/.test(pin.id)) {
			toast(`Statsify can't open on ${name}`, { tone: "error" });
			return;
		}
		setLayout({ start: on ? { kind: pin.kind, id: pin.id, name, account } : { kind: "page", path: "/" } });
		toast(on ? `Statsify will open on ${name}` : "Statsify will open on Overview", { tone: "success" });
	};
	const actionsFor = (pin: PinRef, index: number): PinActions => ({
		index,
		count: shelf.pins.length,
		onMove: (by) => reorder.moveTo(pinKey(pin), by < 0 ? "up" : "down"),
		onUnpin: () => unpin(pin, index),
		start: startsHere(pin),
		onStart: () => toggleStart(pin),
	});

	return (
		<div className="mt-4">
			<p id="pinned-heading" className={cn("eyebrow mb-1.5 hidden px-3", !collapsed && "lg:block")}>
				Pinned
			</p>
			<p id="pin-reorder-hint" className="sr-only">
				{collapsed
					? `Press ${ALT_KEY_NAME} with the up or down arrow to reorder.`
					: `Drag to reorder, use the pin's options menu, or press ${ALT_KEY_NAME} with the up or down arrow.`}
			</p>
			<ul ref={listRef} aria-labelledby="pinned-heading" className="space-y-0.5 select-none" {...reorder.listProps}>
				{shelf.pins.map((pin, index) => {
					if (pin.kind === "folder") {
						const folder = shelf.folders.find((f) => f.id === pin.id);
						return folder ? (
							<FolderRow
								key={`f:${pin.id}`}
								itemProps={reorder.itemProps(pinKey(pin), !collapsed)}
								className={dragClass(pin) || undefined}
								folder={folder}
								labels={shelf.labels}
								collapsed={collapsed}
								open={openFolders.includes(folder.id)}
								onToggle={() => toggleFolder(folder.id)}
								actions={actionsFor(pin, index)}
							/>
						) : null;
					}
					const label = shelf.labels[pin.id];
					return (
						<li key={`p:${pin.id}`} className={cn("group/pin relative", dragClass(pin))} {...reorder.itemProps(pinKey(pin), !collapsed)}>
							<PlaylistLink id={pin.id} label={label} collapsed={collapsed} reorderable />
							<PinMenu name={label?.name ?? "playlist"} collapsed={collapsed} actions={actionsFor(pin, index)} />
						</li>
					);
				})}
			</ul>
		</div>
	);
}

/** Phones have no sidebar: the pins sit at the top of the More sheet instead. */
export function MobilePins({ onNavigate }: { onNavigate: () => void }) {
	const shelf = useShelf();
	if (!shelf.account || !shelf.pins.length) return null;
	return (
		<div className="mb-3">
			<p id="mobile-pinned" className="eyebrow mb-2 px-1">
				Pinned
			</p>
			<ul aria-labelledby="mobile-pinned" className="grid grid-cols-2 gap-2">
				{shelf.pins.map((pin) => {
					const folder = pin.kind === "folder" ? shelf.folders.find((f) => f.id === pin.id) : undefined;
					if (pin.kind === "folder" && !folder) return null;
					const label = shelf.labels[pin.id];
					return (
						<li key={`${pin.kind}:${pin.id}`}>
							<NavLink
								to={folder ? `/library?folder=${encodeURIComponent(folder.id)}` : `/playlist/${pin.id}`}
								{...prefetchOnIntent(folder ? "/library" : "/playlist/")}
								onClick={onNavigate}
								className="flex h-12 items-center gap-2.5 rounded-xl bg-surface-2 px-2.5 text-sm font-semibold"
							>
								{folder ? (
									<span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
										<FolderIcon className="size-4" />
									</span>
								) : (
									<Thumb label={label} className="size-7" />
								)}
								<span className="min-w-0 truncate">{folder ? folder.name : (label?.name ?? "Playlist")}</span>
							</NavLink>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
