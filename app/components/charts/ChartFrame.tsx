import { Table2, ChartColumn } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Skeleton } from "../ui/Feedback";

interface TableData {
	columns: string[];
	rows: (string | number)[][];
}

/** The card of every chart. "Table" shows the same figures as a table, for whoever can't read the chart. */
export function ChartFrame({
	title,
	description,
	table,
	children,
	className,
}: {
	title: string;
	description?: ReactNode;
	table?: TableData;
	children: ReactNode;
	className?: string;
}) {
	const [showTable, setShowTable] = useState(false);
	return (
		<section className={cn("card flex min-w-0 flex-col p-5 sm:p-6", className)} aria-label={title}>
			{/* Beside the title only: the button would squeeze the description into a narrow column on a phone. */}
			<div className="mb-5">
				<div className="flex items-start justify-between gap-3">
					<h3 className="min-w-0 font-bold break-words text-fg">{title}</h3>
					{table ? (
						// Keeps its name: "Chart, pressed" would tell a screen reader the opposite.
						<button
							type="button"
							aria-pressed={showTable}
							onClick={() => setShowTable((v) => !v)}
							data-tip={showTable ? "Back to the chart" : "Show as table"}
							className="-my-1 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-muted transition-colors hover:bg-surface-2 hover:text-fg aria-pressed:bg-surface-2 aria-pressed:text-fg"
						>
							{showTable ? <ChartColumn aria-hidden className="size-3.5" /> : <Table2 aria-hidden className="size-3.5" />}
							Table
						</button>
					) : null}
				</div>
				{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
			</div>
			{showTable && table ? <DataTable table={table} caption={title} /> : <div className="min-w-0 flex-1">{children}</div>}
		</section>
	);
}

/** ChartFrame's card, title and description lines, and a plot. */
export function ChartFrameSkeleton({ className }: { className?: string }) {
	return (
		<div aria-hidden className={cn("card flex min-w-0 flex-col p-5 sm:p-6", className)}>
			<Skeleton className="my-1 h-4 w-40 max-w-full" />
			<Skeleton className="mt-2 h-3.5 w-64 max-w-full" />
			<Skeleton className="mt-6 h-52 w-full rounded-lg" />
		</div>
	);
}

function DataTable({ table, caption }: { table: TableData; caption: string }) {
	return (
		// It scrolls and holds nothing to press: focusable, or the keyboard couldn't scroll it.
		<div role="region" aria-label={`${caption}, as a table`} tabIndex={0} className="max-h-80 overflow-auto rounded-lg border border-line">
			<table className="w-full text-left text-sm">
				<caption className="sr-only">{caption}</caption>
				<thead className="sticky top-0 bg-surface-2 shadow-[0_1px_0_var(--border)]">
					<tr>
						{table.columns.map((c, i) => (
							<th key={c} scope="col" className={cn("px-3 py-2 font-semibold text-muted", i > 0 && "text-right")}>
								{c}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{table.rows.map((row, r) => (
						<tr key={r} className="border-t border-line">
							{row.map((cell, i) =>
								i === 0 ? (
									<th key={i} scope="row" className="px-3 py-2 font-medium text-fg">
										{cell}
									</th>
								) : (
									<td key={i} className="px-3 py-2 text-right text-muted tabular-nums">
										{cell}
									</td>
								),
							)}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** For the eye only: `ChartStatus` reads the same out. */
export function ChartTooltip({ x, y, label, value, align = "center" }: { x: number | string; y: number; label: ReactNode; value: ReactNode; align?: "center" | "left" | "right" }) {
	return (
		<div
			aria-hidden
			className="pointer-events-none absolute z-20 rounded-lg border border-line-strong bg-surface-2 px-3 py-2 text-xs shadow-pop"
			style={{
				left: x,
				top: y,
				transform: `translate(${align === "center" ? "-50%" : align === "right" ? "-100%" : "0"}, calc(-100% - 10px))`,
			}}
		>
			<div className="font-bold whitespace-nowrap text-fg tabular-nums">{value}</div>
			<div className="whitespace-nowrap text-muted">{label}</div>
		</div>
	);
}

/**
 * What the arrow keys or the pointer have picked, for screen readers. Always in the page and outside the chart's
 * image: a live region that appears with its first text, or sits in an image, is often never announced.
 */
export function ChartStatus({ children }: { children: ReactNode }) {
	return (
		<span role="status" className="sr-only">
			{children}
		</span>
	);
}
