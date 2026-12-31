import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { formatCompact, pluralize, wholePercents } from "../../lib/format";
import { Skeleton } from "../ui/Feedback";
import { LeadMark, LeadText, type Lead } from "../ui/Lead";
import { ChartStatus, ChartTooltip } from "./ChartFrame";
import { leaveUnlessTouch } from "./pointer";
import { COLUMN_GAP, LABEL_CHAR_PX, labelStep, niceTicks } from "./scale";

/** By its own width: two to a row on a phone, a tile has about 110 px for its words. */
const TILE_BODY = "flex flex-col gap-1.5 p-3 @min-[14rem]:gap-2 @min-[14rem]:p-5";

export function StatTile({
	label,
	period,
	value,
	sub,
	icon,
	delta,
	lead,
	className,
}: {
	label: string;
	/** "30 days", after the label, or under it in a narrow tile. */
	period?: string;
	value: ReactNode;
	sub?: ReactNode;
	icon?: ReactNode;
	delta?: { value: number; label: string } | null;
	/** Where the tile leads, for a `value` in words. */
	lead?: Lead | null;
	className?: string;
}) {
	const leads = lead && typeof value === "string" ? { lead, value } : null;
	const figure = "text-xl font-extrabold tracking-tight text-fg @min-[10.5rem]:text-2xl @min-[14rem]:text-3xl";
	return (
		<div className={cn("card card-interactive @container relative min-w-0", className)}>
			<div className={TILE_BODY}>
				<div className="flex items-start justify-between gap-2">
					<p className="text-xs font-medium text-muted @min-[14rem]:text-sm">
						{label}
						{period ? (
							<>
								<span className="hidden @min-[14rem]:inline"> · </span>
								<span className="block @min-[14rem]:inline">
									{period}
									{leads ? <LeadMark /> : null}
								</span>
							</>
						) : leads ? (
							<LeadMark />
						) : null}
					</p>
					{icon ? <span aria-hidden className="hidden text-accent-text @min-[9.25rem]:block [&_svg]:size-4">{icon}</span> : null}
				</div>
				{leads ? (
					<p className={figure}>
						<LeadText lead={leads.lead} className="line-clamp-3 [overflow-wrap:anywhere] @min-[14rem]:line-clamp-2">
							{leads.value}
						</LeadText>
					</p>
				) : (
					<p className={cn(figure, "line-clamp-3 break-words @min-[14rem]:line-clamp-2")}>{value}</p>
				)}
				{delta ? <Delta value={delta.value} label={delta.label} /> : sub ? (
					<p className="line-clamp-3 text-xs break-words text-muted @min-[14rem]:line-clamp-2 @min-[14rem]:text-sm">{sub}</p>
				) : null}
			</div>
		</div>
	);
}

/** A change that rounds to 0 % gets no arrow. */
function Delta({ value, label }: { value: number; label: string }) {
	// Rounded away from zero either way: Math.round alone would show +0.5 % as a rise and −0.5 % as no change.
	const pct = Math.sign(value) * Math.round(Math.abs(value * 100));
	return (
		<p className="text-xs text-balance text-muted @min-[14rem]:text-sm">
			<span className={cn("font-semibold", pct > 0 ? "text-accent-text" : "text-fg")}>
				{pct === 0 ? null : (
					<>
						<span aria-hidden>{pct > 0 ? "▲ " : "▼ "}</span>
						<span className="sr-only">{pct > 0 ? "up " : "down "}</span>
					</>
				)}
				{Math.abs(pct)}%
			</span>{" "}
			{label}
		</p>
	);
}

/** StatTile's card, padding and line heights, so nothing moves when it fills in. */
export function StatTileSkeleton({ className }: { className?: string }) {
	return (
		<div aria-hidden className={cn("card @container min-w-0", className)}>
			<div className={TILE_BODY}>
				<Skeleton className="my-0.5 h-3 w-1/2 @min-[14rem]:h-4" />
				<Skeleton className="my-1 h-5 w-2/3 @min-[10.5rem]:h-6 @min-[14rem]:h-7" />
				<Skeleton className="my-0.5 h-3 w-3/5 @min-[14rem]:h-4" />
			</div>
		</div>
	);
}

interface BarItem {
	key: string;
	label: string;
	sublabel?: string;
	/** Without one, the row has no bar. */
	value?: number;
	display: string;
	href?: string;
	/** A button instead of a link. */
	onSelect?: () => void;
	leading?: ReactNode;
}

/** A row's bar, `share` of its width. A `track` behind it stands for 100 %: none where the longest bar is full. */
export function Bar({ share, track = false, className }: { share: number; track?: boolean; className: string }) {
	return (
		<span aria-hidden className={cn("block rounded-full", track && "bg-surface-3", className)}>
			<span className="block h-full rounded-full bg-chart transition-[width] duration-500" style={{ width: `${Math.max(1.5, share * 100)}%` }} />
		</span>
	);
}

/**
 * Bars are measured against the longest one, or `max`. With `max={1}` they are shares of a whole, so each has a track.
 * `ranked={false}`: no position numbers.
 */
export function BarList({ items, max, label, ranked = true }: { items: BarItem[]; max?: number; label: string; ranked?: boolean }) {
	const top = max ?? (Math.max(0, ...items.map((i) => i.value ?? 0)) || 1);
	return (
		<ol aria-label={label} className="@container space-y-1">
			{items.map((item, idx) => {
				const content = (
					<>
						{ranked ? <span className="w-5 shrink-0 text-right text-xs text-subtle tabular-nums">{idx + 1}</span> : null}
						{/* On a small phone at a large interface size, the names need its room more. */}
						{item.leading ? <span className="hidden shrink-0 @[13rem]:block">{item.leading}</span> : null}
						<span className="min-w-0 flex-1">
							{/* The figure moves below the name when both don't fit, rather than squeezing it out. */}
							<span className="flex flex-wrap items-baseline gap-x-3">
								<span className="min-w-0 flex-1 basis-20 truncate text-sm font-semibold text-fg">{item.label}</span>
								{item.display ? <span className="max-w-full shrink-0 text-sm text-muted tabular-nums">{item.display}</span> : null}
							</span>
							{item.sublabel ? <span className="block truncate text-xs text-muted">{item.sublabel}</span> : null}
							{item.value === undefined ? null : <Bar className="mt-1.5 h-1.5" share={item.value / top} track={max === 1} />}
						</span>
					</>
				);
				return (
					<li key={item.key}>
						{item.href ? (
							<Link to={item.href} className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2">
								{content}
							</Link>
						) : item.onSelect ? (
							<button
								type="button"
								onClick={item.onSelect}
								className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
							>
								{content}
							</button>
						) : (
							<div className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2">{content}</div>
						)}
					</li>
				);
			})}
		</ol>
	);
}

interface Point {
	t: number;
	v: number;
}

const PAD = { top: 12, right: 12, bottom: 28, left: 44 };

function useWidth(ref: RefObject<HTMLElement | null>, initial: number): number {
	const [width, setWidth] = useState(initial);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const measure = () => setWidth((w) => (Math.abs(el.clientWidth - w) > 2 ? el.clientWidth : w));
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [ref]);
	return width;
}

function linearScales(count: number, innerW: number, innerH: number, top: number) {
	return {
		x: (i: number) => PAD.left + (count <= 1 ? innerW / 2 : (i / (count - 1)) * innerW),
		y: (v: number) => PAD.top + innerH - (v / top) * innerH,
	};
}

/** The last round tick at or above the highest point. */
function axisTop(points: Point[]): number {
	const ticks = niceTicks(Math.max(1, ...points.map((p) => p.v)));
	return ticks[ticks.length - 1];
}

function areaPaths(points: Point[], innerW: number, innerH: number): { line: string; area: string } {
	if (!points.length) return { line: "", area: "" };
	const { x, y } = linearScales(points.length, innerW, innerH, axisTop(points));
	const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
	return { line, area: `${line}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` };
}

/** One series over time; a crosshair and tooltip follow the pointer or the arrow keys. */
export function AreaChart({
	points,
	formatX,
	when = (t) => `in ${formatX(t)}`,
	formatTick,
	formatValue,
	formatAxis = formatValue,
	label,
	height = 240,
}: {
	points: Point[];
	formatX: (t: number) => string;
	/** The time of a point in a sentence. */
	when?: (t: number) => string;
	formatTick?: (t: number) => string;
	formatValue: (v: number) => string;
	/** Shorter, for the value axis. */
	formatAxis?: (v: number) => string;
	label: string;
	height?: number;
}) {
	const gradientId = useId();
	const ref = useRef<HTMLDivElement>(null);
	const [active, setActive] = useState<number | null>(null);
	const width = useWidth(ref, 640);

	const ticks = niceTicks(Math.max(1, ...points.map((p) => p.v)));
	const innerW = Math.max(10, width - PAD.left - PAD.right);
	const innerH = height - PAD.top - PAD.bottom;
	const { x, y } = linearScales(points.length, innerW, innerH, ticks[ticks.length - 1]);
	// Hovering renders on every pointer move, and the paths can be long.
	const { line, area } = useMemo(() => areaPaths(points, innerW, innerH), [points, innerW, innerH]);

	const xTickCount = Math.max(2, Math.min(6, Math.floor(innerW / 110)));
	const xTicks = points.length
		? Array.from({ length: Math.min(xTickCount, points.length) }, (_, k) => Math.round((k / Math.max(1, Math.min(xTickCount, points.length) - 1)) * (points.length - 1)))
		: [];

	const onMove = (clientX: number) => {
		const rect = ref.current?.getBoundingClientRect();
		if (!rect || !points.length) return;
		const rel = (clientX - rect.left - PAD.left) / innerW;
		setActive(Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1)))));
	};

	const onKey = (e: KeyboardEvent) => {
		if (!points.length) return;
		if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
			e.preventDefault();
			setActive((a) => Math.max(0, Math.min(points.length - 1, (a ?? points.length - 1) + (e.key === "ArrowRight" ? 1 : -1))));
		} else if (e.key === "Home" || e.key === "End") {
			// Prevented too: the page would jump to its top or bottom.
			e.preventDefault();
			setActive(e.key === "Home" ? 0 : points.length - 1);
		}
	};

	const last = points[points.length - 1];
	const peak = points.reduce((best, p) => (p.v > best.v ? p : best), points[0] ?? { t: 0, v: 0 });

	return (
		// The live region sits beside the image, whose contents screen readers skip.
		<div className="relative w-full">
			<div
				ref={ref}
				className="w-full touch-pan-y select-none focus-visible:outline-offset-4"
				tabIndex={0}
				role="img"
				aria-label={`${label}. ${pluralize(points.length, "point")}. Peak ${formatValue(peak.v)} ${when(peak.t)}. Latest ${last ? formatValue(last.v) : "none"}. Use left and right arrow keys to explore.`}
				// A tap may bring no move.
				onPointerDown={(e) => onMove(e.clientX)}
				onPointerMove={(e) => onMove(e.clientX)}
				onPointerLeave={leaveUnlessTouch(() => setActive(null))}
				onPointerCancel={() => setActive(null)}
				onBlur={() => setActive(null)}
				onKeyDown={onKey}
			>
				<svg width="100%" height={height} aria-hidden className="block overflow-visible">
					<defs>
						<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0" stopColor="var(--chart-1)" stopOpacity="0.22" />
							<stop offset="1" stopColor="var(--chart-1)" stopOpacity="0.02" />
						</linearGradient>
					</defs>
					{ticks.map((t) => (
						<g key={t}>
							<line x1={PAD.left} x2={PAD.left + innerW} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth="1" />
							<text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-subtle text-[11px] tabular-nums">
								{formatAxis(t)}
							</text>
						</g>
					))}
					{xTicks.map((i) => (
						<text key={i} x={x(i)} y={height - 8} textAnchor={points.length === 1 ? "middle" : i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} className="fill-subtle text-[11px]">
							{(formatTick ?? formatX)(points[i].t)}
						</text>
					))}
					<path d={area} fill={`url(#${gradientId})`} />
					<path d={line} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
					{active !== null && points[active] ? (
						<g>
							<line x1={x(active)} x2={x(active)} y1={PAD.top} y2={PAD.top + innerH} stroke="var(--border-strong)" strokeWidth="1" />
							<circle cx={x(active)} cy={y(points[active].v)} r="5" fill="var(--chart-1)" stroke="var(--surface-1)" strokeWidth="2" />
						</g>
					) : last ? (
						<circle cx={x(points.length - 1)} cy={y(last.v)} r="4" fill="var(--chart-1)" stroke="var(--surface-1)" strokeWidth="2" />
					) : null}
				</svg>
			</div>
			{active !== null && points[active] ? (
				<ChartTooltip
					x={x(active)}
					y={y(points[active].v)}
					align={x(active) < 90 ? "left" : x(active) > width - 90 ? "right" : "center"}
					value={formatValue(points[active].v)}
					label={formatX(points[active].t)}
				/>
			) : null}
			<ChartStatus>{active !== null && points[active] ? `${formatX(points[active].t)}: ${formatValue(points[active].v)}` : ""}</ChartStatus>
		</div>
	);
}

export interface Column {
	key: string;
	label: string;
	value: number;
	tooltip: string;
	/** In the accent colour: by default the one still going. */
	highlight?: boolean;
	/** Its time isn't over yet, which the chart says. */
	soFar?: boolean;
}

/** With more columns than this, only the highest one's value is written on the chart. */
const FEW_COLUMNS = 12;
/** For the values above the columns, and for "so far" under them. */
const VALUE_PX = 18;
const SO_FAR_PX = 14;

/**
 * Ordered categories (hours, weekdays, days of a period). Each column's value stands above it where there are few and
 * they fit; if not, a line at the highest says its value. Hover or the arrow keys show each one's.
 */
export function ColumnChart({
	columns,
	label,
	formatValue,
	formatShort = formatValue,
	height = 200,
	labelEvery = 1,
}: {
	columns: Column[];
	label: string;
	formatValue: (v: number) => string;
	/** Above a column: the figure without its words. */
	formatShort?: (v: number) => string;
	height?: number;
	labelEvery?: number;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const width = useWidth(ref, 0);
	const [active, setActive] = useState<number | null>(null);
	const max = Math.max(1, ...columns.map((c) => c.value));
	const peak = columns.reduce((b, c, i) => (c.value > columns[b].value ? i : b), 0);
	const unfinished = columns.findIndex((c) => c.soFar);
	const plotH = height - 24 - (unfinished >= 0 ? SO_FAR_PX : 0);
	const barsH = plotH - VALUE_PX;
	// The data can change under a hovered column.
	const hovered = active !== null ? columns[active] : undefined;
	const step = labelStep(
		columns.map((c) => c.label),
		width,
		labelEvery,
	);
	const columnWidth = columns.length ? (width - COLUMN_GAP * (columns.length - 1)) / columns.length : 0;
	const few = columns.length <= FEW_COLUMNS;
	const values = columns.map((c) => (c.value > 0 ? formatShort(c.value) : ""));
	const everyValue = few && labelStep(values, width) === 1;
	// Its own label isn't always one of those that fit.
	const soFarText = unfinished % step === 0 ? "so far" : `${columns[unfinished]?.label} so far`;
	const tooltipOf = (c: Column) => (c.soFar ? `${c.tooltip} so far` : c.tooltip);

	/** Centred under its column, but kept inside the chart. */
	const under = (i: number, text: string) => {
		if (width <= 0) return { left: `${((i + 0.5) / columns.length) * 100}%`, transform: "translateX(-50%)" };
		const centre = i * (columnWidth + COLUMN_GAP) + columnWidth / 2;
		const half = (text.length * LABEL_CHAR_PX) / 2;
		if (centre - half < 0) return { left: 0 };
		return centre + half > width ? { right: 0 } : { left: centre, transform: "translateX(-50%)" };
	};

	const onKey = (e: KeyboardEvent) => {
		if (!columns.length) return;
		const last = columns.length - 1;
		const next =
			e.key === "ArrowRight"
				? Math.min(last, (active ?? peak - 1) + 1)
				: e.key === "ArrowLeft"
					? Math.max(0, (active ?? peak + 1) - 1)
					: e.key === "Home"
						? 0
						: e.key === "End"
							? last
							: null;
		if (next === null) return;
		e.preventDefault();
		setActive(next);
	};

	return (
		// The live region sits beside the image, as in AreaChart.
		<div className="relative" onPointerLeave={leaveUnlessTouch(() => setActive(null))} onPointerCancel={() => setActive(null)}>
			<div
				ref={ref}
				role="img"
				tabIndex={0}
				aria-label={`${label}. Highest: ${columns[peak]?.label} with ${formatValue(columns[peak]?.value ?? 0)}. Use left and right arrow keys to explore.`}
				className="rounded-sm focus-visible:outline-offset-4"
				onBlur={() => setActive(null)}
				onKeyDown={onKey}
			>
				<div className="relative flex items-end gap-[2px] border-b border-line" style={{ height: plotH }}>
					{!everyValue && width > 0 && columns[peak]?.value > 0 ? (
						<p aria-hidden className="absolute inset-x-0 top-0 border-b border-dashed border-line-strong text-[11px] whitespace-nowrap text-muted tabular-nums" style={{ height: VALUE_PX }}>
							{formatValue(columns[peak].value)}
						</p>
					) : null}
					{columns.map((c, i) => (
						<div
							key={c.key}
							className="group relative flex h-full flex-1 flex-col items-center justify-end"
							onPointerEnter={() => setActive(i)}
						>
							{everyValue ? <span aria-hidden className="pb-0.5 text-[11px] leading-4 whitespace-nowrap text-muted tabular-nums">{values[i]}</span> : null}
							<div
								className={cn(
									"shrink-0 rounded-t-[4px] transition-[height,background-color] duration-500",
									few ? "w-3/4 max-w-16" : "w-full max-w-6",
									(c.highlight ?? c.soFar) || active === i ? "bg-accent" : "bg-chart",
								)}
								style={{ height: Math.max(c.value > 0 ? 2 : 0, (c.value / max) * barsH), opacity: active === null || active === i ? 1 : 0.55 }}
							/>
						</div>
					))}
				</div>
				<div aria-hidden className="relative mt-2 h-4 text-[11px] whitespace-nowrap text-subtle">
					{columns.map((c, i) =>
						i % step === 0 ? (
							<span key={c.key} className="absolute top-0" style={under(i, c.label)}>
								{c.label}
							</span>
						) : null,
					)}
				</div>
				{unfinished >= 0 ? (
					<div aria-hidden className="relative text-[11px] leading-[14px] whitespace-nowrap text-muted" style={{ height: SO_FAR_PX }}>
						<span className="absolute top-0" style={under(unfinished, soFarText)}>
							{soFarText}
						</span>
					</div>
				) : null}
			</div>
			{active !== null && hovered ? (
				<ChartTooltip
					x={`${((active + 0.5) / columns.length) * 100}%`}
					y={plotH - (hovered.value / max) * barsH}
					value={formatValue(hovered.value)}
					label={tooltipOf(hovered)}
					align={active < 2 ? "left" : active > columns.length - 3 ? "right" : "center"}
				/>
			) : null}
			<ChartStatus>{hovered ? `${tooltipOf(hovered)}: ${formatValue(hovered.value)}` : ""}</ChartStatus>
		</div>
	);
}

export function Meter({ value, label, valueText }: { value: number; label: string; valueText: string }) {
	const pct = Math.max(0, Math.min(1, value)) * 100;
	return (
		<div>
			<div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
				<span className="font-medium text-fg">{label}</span>
				<span className="text-muted tabular-nums">{valueText}</span>
			</div>
			<div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-valuetext={valueText} className="h-2 rounded-full bg-surface-3">
				<div className="h-2 rounded-full bg-chart transition-[width] duration-700" style={{ width: `${pct}%` }} />
			</div>
		</div>
	);
}

const PART_COLOR = { accent: "bg-chart", half: "bg-chart/50", muted: "bg-chart-muted" };

export function SplitBar({ parts, label }: { parts: { label: string; value: number; tone: keyof typeof PART_COLOR }[]; label: string }) {
	const total = parts.reduce((n, p) => n + p.value, 0) || 1;
	const pct = wholePercents(parts.map((p) => p.value));
	return (
		<div>
			<div role="img" aria-label={`${label}: ${parts.map((p, i) => `${p.label} ${pct[i]}%`).join(", ")}`} className="flex h-4 gap-[2px] overflow-hidden rounded-[4px]">
				{parts.map((p) => (p.value > 0 ? <div key={p.label} className={PART_COLOR[p.tone]} style={{ width: `${(p.value / total) * 100}%` }} /> : null))}
			</div>
			<ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
				{parts.map((p, i) => (
					<li key={p.label} className="flex items-center gap-2">
						<span aria-hidden className={cn("size-2.5 rounded-[3px]", PART_COLOR[p.tone])} />
						{p.label} <span className="font-semibold text-fg tabular-nums">{pct[i]}%</span>{" "}
						<span className="text-subtle tabular-nums">{formatCompact(p.value)}</span>
					</li>
				))}
			</ul>
		</div>
	);
}
