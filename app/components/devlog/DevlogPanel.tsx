import { ArrowUp, Bug, ClipboardCopy, Download, Pause, Play, SquareTerminal, Trash2 } from "lucide-react";
import {
	useCallback,
	useDeferredValue,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type KeyboardEvent,
} from "react";
import { downloadText } from "../../history/csv";
import { useHistory } from "../../history/store";
import { copyText } from "../../lib/clipboard";
import {
	clearDevlog,
	devlogDropped,
	devlogEpoch,
	devlogVersion,
	getDevlog,
	isProblem,
	subscribeDevlog,
	useDevlogUI,
	WAITING,
	type DevlogTab,
	type LogEntry,
} from "../../lib/devlog";
import { formatNumber, pluralize } from "../../lib/format";
import { useMediaQuery } from "../../lib/hooks";
import { IS_DESKTOP } from "../../lib/platform";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { useAuth } from "../../spotify/auth";
import { Button } from "../ui/Button";
import { Segmented } from "../ui/Controls";
import { Dialog } from "../ui/Dialog";
import { FilterInput } from "../ui/FilterInput";
import { openDevTools } from "./devtools";
import { attemptsIn, filterFor, groupProblems, lineOf, onTab } from "./entries";
import { LogRow } from "./LogRow";
import { deviceInfo, infoText, stateInfo, type SystemInfo } from "./systemInfo";

const TABS: { value: DevlogTab; label: string; empty: string }[] = [
	{ value: "all", label: "All", empty: "Nothing logged yet." },
	{ value: "errors", label: "Errors", empty: "No problems so far." },
	{ value: "network", label: "Network", empty: "No requests yet." },
	{ value: "desktop", label: "Desktop", empty: "No calls to the desktop app yet." },
	{ value: "events", label: "Events", empty: "Nothing has happened yet." },
	{ value: "console", label: "Console", empty: "Nothing in the console yet." },
	{ value: "system", label: "System", empty: "" },
];

const PAGE = 200;
/** Scrolled this far (px), someone reads older entries. */
const FROM_TOP = 8;

function SystemTab() {
	const [device, setDevice] = useState<SystemInfo>({});
	// Their changes draw it again.
	useAuth((s) => s.status);
	useHistory((s) => s.dataset ?? s.status);
	usePlayer((s) => s.state);
	useSettings();
	useEffect(() => {
		let live = true;
		void deviceInfo().then((info) => live && setDevice(info));
		return () => void (live = false);
	}, []);
	const info = { ...device, ...stateInfo() };
	return (
		<div className="space-y-3">
			<dl className="grid gap-x-4 rounded-xl border border-line p-4 text-xs sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-y-2">
				{Object.entries(info).map(([name, value]) => (
					<div key={name} className="contents">
						<dt className="font-semibold text-muted">{name}</dt>
						<dd className="text-fg [overflow-wrap:anywhere] max-sm:mb-2.5">{value}</dd>
					</div>
				))}
			</dl>
			<Button
				variant="outline"
				size="sm"
				icon={<ClipboardCopy aria-hidden className="size-4" />}
				onClick={() => void copyText(infoText(info), "System info copied")}
			>
				Copy system info
			</Button>
		</div>
	);
}

async function exportLog(): Promise<void> {
	const now = new Date().toISOString();
	const entries = getDevlog();
	const problems = groupProblems(entries.filter(isProblem).reverse()).map(lineOf);
	const log = {
		exportedAt: now,
		system: { ...(await deviceInfo()), ...stateInfo() },
		problems,
		dropped: devlogDropped(),
		entries,
	};
	downloadText(
		`statsify-log-${now.replace(/[:.]/g, "-").slice(0, 19)}.json`,
		JSON.stringify(log, null, 2),
		"application/json",
	);
}

/** The log as it was when someone stopped to read it, so nothing moves under them. */
interface Held {
	list: readonly LogEntry[];
	epoch: number;
	/** With Pause, which lasts until Resume, rather than by scrolling or opening an entry. */
	paused: boolean;
}

function Entries({ tab, query, setQuery }: { tab: DevlogTab; query: string; setQuery: (query: string) => void }) {
	const box = useRef<HTMLDivElement>(null);
	const version = useSyncExternalStore(subscribeDevlog, devlogVersion);
	const [holding, setHeld] = useState<Held | null>(null);
	const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
	const [current, setCurrent] = useState<number | null>(null);
	const [limit, setLimit] = useState(PAGE);
	// Once cleared, as when its account signs out, what was held must not be shown any more.
	const held = holding?.epoch === devlogEpoch() ? holding : null;
	const all = useMemo(() => {
		// A copy: the log itself changes in place.
		const now = [...getDevlog()];
		if (!held?.list.some((e) => e.status === WAITING)) return held?.list ?? now;
		// How a call ended shows all the same. One not found has been counted into the entry before it.
		return held.list.flatMap((e) => (e.status === WAITING ? (now.find((x) => x.id === e.id) ?? []) : e));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [held, version]);
	const q = useDeferredValue(query);

	const { shown, total, attempts } = useMemo(() => {
		const onThis: LogEntry[] = [];
		for (let i = all.length - 1; i >= 0; i--) if (onTab(all[i], tab)) onThis.push(all[i]);
		const rows = tab === "errors" ? groupProblems(onThis) : onThis;
		return { shown: rows.filter(filterFor(q)), total: rows.length, attempts: attemptsIn(all) };
	}, [all, tab, q]);
	const before = useMemo(() => new Map(held?.list.map((e) => [e.id, e.count ?? 1])), [held]);
	const fresh = held ? getDevlog().filter((e) => (e.count ?? 1) > (before.get(e.id) ?? 0) && onTab(e, tab)).length : 0;

	// What is on screen, not the log as it is by now: with entries that aren't drawn yet, the row being
	// pressed would move from under the pointer before the click.
	const drawn = useRef(all);
	useLayoutEffect(() => void (drawn.current = all), [all]);
	const hold = useCallback((paused: boolean) => {
		setHeld((h) =>
			h?.epoch === devlogEpoch()
				? paused && !h.paused
					? { ...h, paused }
					: h
				: { list: drawn.current, epoch: devlogEpoch(), paused },
		);
	}, []);
	const follow = () => {
		setHeld(null);
		setOpen(new Set());
		box.current?.scrollTo({ top: 0 });
	};
	// Back at the newest with everything closed, the list follows the log again.
	const release = useCallback((stillOpen: number) => {
		if (stillOpen === 0 && box.current!.scrollTop <= FROM_TOP) setHeld((h) => (h?.paused ? h : null));
	}, []);
	const onToggle = useCallback(
		(id: number) => {
			const next = new Set(open);
			if (!next.delete(id)) next.add(id);
			setOpen(next);
			if (next.has(id)) hold(false);
			else release(next.size);
		},
		[open, hold, release],
	);
	const onScroll = () => (box.current!.scrollTop > FROM_TOP ? hold(false) : release(open.size));

	// The arrow keys move between the entries, as in a list box: a tab stop each would be hundreds.
	const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
		if (!(e.target as HTMLElement).dataset.entry) return;
		const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-entry]")];
		const at = rows.indexOf(e.target as HTMLElement);
		const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		rows[to]?.focus();
	};
	const visible = shown.slice(0, limit);
	const tabStop = visible.some((e) => e.id === current) ? current : visible[0]?.id;

	const count = `${q.trim() ? `${formatNumber(shown.length)} of ` : ""}${formatNumber(total)} ${total === 1 ? "entry" : "entries"}, newest first`;
	const dropped = tab === "all" && !q.trim() ? devlogDropped() : 0;
	// Read out when the filter or tab changes, not for every entry that arrives.
	const [said, setSaid] = useState({ tab, q, text: "" });
	if (said.tab !== tab || said.q !== q) {
		setSaid({ tab, q, text: count });
		setLimit(PAGE);
	}

	return (
		<>
			<div className="flex flex-wrap items-center gap-2">
				<FilterInput
					value={query}
					onChange={setQuery}
					label="Filter the log"
					placeholder="Filter: 429, player, -lrclib"
					className="!h-9 !w-auto flex-1 basis-56"
				/>
				<Tool
					icon={held?.paused ? Play : Pause}
					label={held?.paused ? "Resume" : "Pause"}
					onClick={() => (held?.paused ? follow() : hold(true))}
				/>
				<Tool
					icon={Trash2}
					label="Clear"
					onClick={() => {
						clearDevlog();
						follow();
					}}
				/>
				<Tool
					icon={ClipboardCopy}
					label="Copy"
					onClick={() =>
						void copyText(
							`Statsify ${__APP_VERSION__} · ${navigator.userAgent}\n${shown.map(lineOf).join("\n")}`,
							`Copied ${pluralize(shown.length, "line")}`,
						)
					}
				/>
				<Tool icon={Download} label="Export" onClick={() => void exportLog()} />
				<Tool icon={SquareTerminal} label="Developer tools" onClick={openDevTools} />
			</div>
			<div className="flex min-h-6 items-center justify-between gap-3 text-xs">
				<p className="text-muted">
					{held?.paused ? "Paused · " : ""}
					{count}
					{dropped ? `. ${formatNumber(dropped)} older ones made way` : ""}
				</p>
				{fresh > 0 ? (
					<button
						type="button"
						className="inline-flex min-h-6 shrink-0 items-center gap-1 font-bold text-accent-text hover:underline"
						onClick={() => {
							follow();
							// It goes away: Tab carries on from the list.
							box.current?.focus({ preventScroll: true });
						}}
					>
						<ArrowUp aria-hidden className="size-3.5" />
						{formatNumber(fresh)} new
					</button>
				) : null}
			</div>
			<p role="status" className="sr-only">
				{said.text}
			</p>
			<div
				ref={box}
				tabIndex={-1}
				onScroll={onScroll}
				className="@container h-[max(13rem,calc(100dvh-24rem))] overflow-y-auto rounded-xl border border-line -outline-offset-2 md:h-[max(13rem,min(40rem,calc(100dvh-20rem)))]"
			>
				{visible.length ? (
					// Held from the press on: an entry arriving before the button is let go would move another under it.
					<ol
						aria-label="Log entries"
						onPointerDown={() => hold(false)}
						onKeyDown={onKeyDown}
						onFocus={(e) =>
							setCurrent(
								Number(
									(e.target as HTMLElement).closest("li")?.querySelector<HTMLElement>("[data-entry]")?.dataset.entry,
								) || null,
							)
						}
					>
						{visible.map((e) => (
							<LogRow
								key={e.id}
								entry={e}
								attempt={attempts.get(e.id)}
								open={open.has(e.id)}
								tabStop={e.id === tabStop}
								onToggle={onToggle}
							/>
						))}
					</ol>
				) : (
					<p className="grid h-full place-items-center p-6 text-center text-sm text-muted">
						{q.trim() && total ? "Nothing here matches that filter." : TABS.find((t) => t.value === tab)!.empty}
					</p>
				)}
				{shown.length > visible.length ? (
					<div className="flex justify-center p-3">
						<Button variant="ghost" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
							Show older ({formatNumber(shown.length - visible.length)})
						</Button>
					</div>
				) : null}
			</div>
		</>
	);
}

/** On a phone only its icon shows, with its name as a tooltip. */
function Tool({ icon: Icon, label, onClick }: { icon: typeof Bug; label: string; onClick: () => void }) {
	const wide = useMediaQuery("(min-width: 48rem)");
	return (
		<Button
			variant="outline"
			size="sm"
			className={wide ? undefined : "!px-2.5"}
			data-tip={wide ? undefined : label}
			icon={<Icon aria-hidden className="size-4" />}
			onClick={onClick}
		>
			<span className={wide ? undefined : "sr-only"}>{label}</span>
		</Button>
	);
}

/** How many entries each tab holds, for its label. */
function useCounts(): Partial<Record<DevlogTab, number>> {
	const version = useSyncExternalStore(subscribeDevlog, devlogVersion);
	return useMemo(() => {
		const problems = getDevlog().filter(isProblem);
		const network = getDevlog().reduce((n, e) => n + Number(e.kind === "api"), 0);
		const desktop = getDevlog().reduce((n, e) => n + Number(e.kind === "ipc"), 0);
		return { errors: groupProblems(problems.reverse()).length, network, desktop };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [version]);
}

function Contents() {
	const { tab, setTab } = useDevlogUI();
	const [query, setQuery] = useState("");
	const counts = useCounts();
	return (
		<div className="space-y-3">
			<Segmented
				label="Show"
				size="sm"
				value={tab}
				onChange={setTab}
				options={TABS.filter((t) => t.value !== "desktop" || IS_DESKTOP).map((t) => ({
					value: t.value,
					label: counts[t.value] ? `${t.label} (${formatNumber(counts[t.value]!)})` : t.label,
				}))}
			/>
			{tab === "system" ? <SystemTab /> : <Entries tab={tab} query={query} setQuery={setQuery} />}
		</div>
	);
}

/** Closed, it holds nothing and doesn't follow the log. */
export function DevlogPanel() {
	const open = useDevlogUI((s) => s.open);
	const hide = useDevlogUI((s) => s.hide);
	return (
		<Dialog
			open={open}
			onClose={hide}
			title="Developer log"
			className="w-[min(80rem,calc(100vw-1.5rem))]"
			header={(titleId) => (
				<div>
					<h2 id={titleId} className="flex items-center gap-2 text-xl font-bold">
						<Bug aria-hidden className="size-5 text-accent-text" /> Developer log
					</h2>
					<p className="mt-1 text-sm text-muted">
						What Statsify has done, kept on this device until it closes. Sign-ins, addresses and people's names are
						masked; music and playlists aren't.
					</p>
				</div>
			)}
		>
			<Contents />
		</Dialog>
	);
}
