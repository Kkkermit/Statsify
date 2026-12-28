import { Check, CircleCheck, FileWarning, LoaderCircle, Replace, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, type Ref } from "react";
import type { AccountData, FoundData, PartId } from "../../accountData/types";
import { declineFound, keepFound, partsOnOffer, tickParts, useImportJob } from "../../history/importJob";
import { formatDate, pluralize } from "../../lib/format";
import { Button, ButtonLink } from "../ui/Button";
import { Notice } from "../ui/Feedback";
import { KEPT_INSIGHTS, leftAlone, PART_TEXT, partFigures, replacing } from "./partText";

/** A part on offer: its name, what it holds and what it adds. The whole row ticks it. */
function PartRow({
	id,
	found,
	keptOn,
	disabled,
}: {
	id: PartId;
	found: FoundData;
	keptOn?: number;
	disabled: boolean;
}) {
	const ticked = useImportJob((s) => !s.unticked.includes(id));
	const { name, adds, personal, again } = PART_TEXT[id];
	const rowId = useId();
	return (
		<li>
			<label className="-mx-3 flex cursor-pointer items-start gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-surface-2">
				<span className="relative mt-0.5 grid size-5 shrink-0 place-items-center">
					<input
						type="checkbox"
						checked={ticked}
						disabled={disabled}
						onChange={(e) => tickParts([id], e.target.checked)}
						aria-labelledby={`${rowId}-name`}
						aria-describedby={`${rowId}-holds ${rowId}-adds`}
						className="peer size-5 cursor-pointer appearance-none rounded-md border-2 border-subtle checked:border-accent checked:bg-accent"
					/>
					<Check
						aria-hidden
						className="pointer-events-none absolute size-3.5 text-accent-ink opacity-0 peer-checked:opacity-100"
					/>
				</span>
				<span className="min-w-0 flex-1 text-sm">
					<span id={`${rowId}-name`} className="block text-base font-medium text-fg">
						{name}
					</span>
					<span id={`${rowId}-holds`} className="mt-0.5 block text-fg">
						{partFigures(id, found.parts)}
					</span>
					<span id={`${rowId}-adds`} className="mt-0.5 block text-muted">
						{adds}
						{personal ? " Kept on this device only." : null}
						{keptOn ? ` ${again} what you kept on ${formatDate(keptOn)}.` : null}
					</span>
				</span>
			</label>
		</li>
	);
}

/** Files that couldn't be read, or only in part, with the reason, and the private ones that were left alone. */
export function ExportNotes({ found, className }: { found: FoundData; className?: string }) {
	const { unread, leftAlone: kinds } = found;
	if (!unread.length && !kinds.length) return null;
	return (
		<div className={className}>
			{unread.length ? (
				<Notice tone="warning" icon={<FileWarning />} className="mb-4">
					<p>{pluralize(unread.length, "file")} couldn't be read in full:</p>
					<ul className="mt-1">
						{unread.map((file, i) => (
							<li key={i}>
								<span className="font-medium">{file.name}</span>: {file.error}
							</li>
						))}
					</ul>
				</Notice>
			) : null}
			{kinds.length ? (
				<p className="flex items-start gap-1.5 text-sm text-muted">
					<ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent-text" />
					<span>Left unopened: {leftAlone(kinds)}.</span>
				</p>
			) : null}
		</div>
	);
}

/** What an import found besides plays, part by part, for the user to keep or leave. */
export function ExportOffer({
	found,
	kept,
	title,
	ref,
	onDecline,
}: {
	found: FoundData;
	/** What this account has kept from an earlier export. */
	kept: AccountData | null;
	title: string;
	ref?: Ref<HTMLElement>;
	onDecline: () => void;
}) {
	const { unticked, keeping, keepError } = useImportJob();
	const headingId = useId();
	const ids = partsOnOffer(found);
	const chosen = ids.filter((id) => !unticked.includes(id)).length;
	const replaces = replacing(ids, kept);
	return (
		<section ref={ref} aria-labelledby={headingId} tabIndex={-1} className="card p-5 outline-none sm:p-6">
			<div className="flex items-center justify-between gap-4">
				<h2 id={headingId} className="font-bold">
					{title}
				</h2>
				{ids.length > 2 ? (
					<button
						type="button"
						disabled={keeping}
						onClick={() => tickParts(ids, !chosen)}
						className="min-h-6 shrink-0 text-sm font-semibold text-muted underline underline-offset-2 hover:text-fg"
					>
						{chosen ? "Untick all" : "Tick all"}
					</button>
				) : null}
			</div>
			<p className="mt-1 text-sm text-muted">
				Tick what to keep. It shows in Insights, stays on this device, and you can remove it whenever you like.
			</p>
			{replaces ? (
				<Notice icon={<Replace />} className="mt-4">
					{replaces}
				</Notice>
			) : null}
			<ul className="mt-3">
				{ids.map((id) => (
					<PartRow key={id} id={id} found={found} keptOn={kept?.importedAt[id]} disabled={keeping} />
				))}
			</ul>
			<ExportNotes found={found} className="mt-3" />
			{keepError ? (
				<p role="alert" className="mt-4 text-sm text-danger">
					Nothing was kept. {keepError}
				</p>
			) : null}
			<div className="mt-5 flex flex-wrap gap-2">
				<Button
					disabled={!chosen || keeping}
					icon={keeping ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : undefined}
					onClick={() => void keepFound()}
				>
					{keepError
						? "Try again"
						: chosen === ids.length && chosen > 1
							? `Keep all ${chosen} parts`
							: `Keep ${pluralize(chosen, "part")}`}
				</Button>
				<Button
					variant="ghost"
					disabled={keeping}
					onClick={() => {
						declineFound();
						onDecline();
					}}
				>
					Not now
				</Button>
			</div>
		</section>
	);
}

/** Says what was kept, in place of the offer. Takes focus as it appears: the button pressed has gone. */
export function ExportKept({ ids }: { ids: PartId[] }) {
	const ref = useRef<HTMLElement>(null);
	useEffect(() => {
		ref.current?.focus({ preventScroll: true });
		ref.current?.scrollIntoView({ block: "nearest" });
	}, []);
	return (
		<section ref={ref} aria-labelledby="export-kept" tabIndex={-1} className="card p-5 outline-none sm:p-6">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
				<h2 id="export-kept" className="flex items-center gap-2 font-bold">
					<CircleCheck aria-hidden className="size-5 shrink-0 text-accent-text" /> Kept {pluralize(ids.length, "part")}{" "}
					of your export
				</h2>
				<ButtonLink to={KEPT_INSIGHTS} size="sm">
					See it in Insights
				</ButtonLink>
			</div>
			<p className="mt-2 text-sm text-muted">{ids.map((id) => PART_TEXT[id].name).join(", ")}.</p>
		</section>
	);
}
