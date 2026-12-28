import { CircleAlert, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { keepParts, removeParts, type useKeptData } from "../../accountData/store";
import type { AccountData, PartId } from "../../accountData/types";
import { formatRelative } from "../../lib/format";
import { toast } from "../../lib/notify";
import { currentSession } from "../../spotify/auth";
import { Button, ButtonLink } from "../ui/Button";
import { Dialog, DialogActions } from "../ui/Dialog";
import { Skeleton } from "../ui/Feedback";
import { KEPT_INSIGHTS, keptParts, PART_TEXT, partFigures } from "./partText";

/** Opening what's kept takes a moment, and most people have nothing: only a longer wait shows a skeleton. */
function useSlow(loading: boolean): boolean {
	const [slow, setSlow] = useState(false);
	useEffect(() => {
		if (!loading) return;
		const id = window.setTimeout(() => setSlow(true), 400);
		return () => {
			window.clearTimeout(id);
			setSlow(false);
		};
	}, [loading]);
	return loading && slow;
}

const failed = (title: string) => (err: unknown) => {
	toast(title, { tone: "error", description: err instanceof Error ? err.message : String(err) });
};

export function KeptParts({ kept, onEmpty }: { kept: ReturnType<typeof useKeptData>; onEmpty: () => void }) {
	const slow = useSlow(kept.loading);
	if (kept.error)
		return (
			<div
				role="alert"
				className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm"
			>
				<CircleAlert aria-hidden className="size-4 shrink-0 text-danger" />
				<span className="min-w-0 flex-1">
					<span className="font-semibold text-fg">What you kept from your export couldn't be opened.</span>{" "}
					<span className="text-muted">{kept.error}</span>
				</span>
				<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} onClick={kept.retry}>
					Try again
				</Button>
			</div>
		);
	if (slow)
		return (
			<div role="status" aria-label="Opening what you kept from your export" className="card space-y-4 p-5 sm:p-6">
				<Skeleton className="h-4 w-44" />
				<Skeleton className="h-10" />
				<Skeleton className="h-10" />
			</div>
		);
	return kept.data && keptParts(kept.data).length ? <KeptList data={kept.data} onEmpty={onEmpty} /> : null;
}

function KeptList({ data, onEmpty }: { data: AccountData; onEmpty: () => void }) {
	const [confirming, setConfirming] = useState(false);
	const buttons = useRef(new Map<PartId, HTMLButtonElement>());
	const ids = keptParts(data);
	const { owner } = data;
	const removing = useRef(new Set<PartId>());

	const remove = async (id: PartId) => {
		if (removing.current.has(id)) return;
		removing.current.add(id);
		const session = currentSession();
		const at = ids.indexOf(id);
		try {
			await removeParts(owner, [id]);
		} catch (err) {
			failed("Couldn't remove it")(err);
			return;
		} finally {
			removing.current.delete(id);
		}
		toast(`Removed ${PART_TEXT[id].name}`, {
			action: {
				label: "Undo",
				run: () => {
					if (currentSession() === session)
						keepParts(owner, data.parts, [id], data.importedAt[id]).catch(failed("Couldn't bring it back"));
				},
			},
		});
		// The button pressed goes with its row: focus moves to the next one.
		const next = ids[at + 1] ?? ids[at - 1];
		if (next) buttons.current.get(next)?.focus();
		else onEmpty();
	};

	return (
		<section aria-labelledby="kept-parts" className="card p-5 sm:p-6">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
				<h2 id="kept-parts" className="font-bold">
					Kept from your export
				</h2>
				<ButtonLink to={KEPT_INSIGHTS} variant="outline" size="sm">
					See it in Insights
				</ButtonLink>
			</div>
			<ul className="mt-2 divide-y divide-line">
				{ids.map((id) => (
					<li key={id} className="flex flex-col justify-between gap-x-4 py-3 @3xs:flex-row @3xs:items-center">
						<div className="min-w-0 text-sm">
							<p className="text-base font-medium">{PART_TEXT[id].name}</p>
							<p className="mt-0.5 flex flex-wrap gap-x-3 text-muted">
								<span>{partFigures(id, data.parts)}</span>
								{data.importedAt[id] ? (
									<span className="whitespace-nowrap text-subtle">Imported {formatRelative(data.importedAt[id])}</span>
								) : null}
							</p>
						</div>
						<Button
							ref={(el) => {
								if (el) buttons.current.set(id, el);
								else buttons.current.delete(id);
							}}
							variant="ghost"
							size="sm"
							className="-ml-4 shrink-0 self-start @3xs:-mr-4 @3xs:ml-0 @3xs:self-center"
							aria-label={`Remove ${PART_TEXT[id].name}`}
							// The row after it comes up under the pointer, and takes the focus: the rest of a double-click,
							// or of a key held down, isn't for that one.
							onClick={(e) => {
								if (e.detail <= 1) void remove(id);
							}}
							onKeyDown={(e) => {
								if (e.repeat && e.key === "Enter") e.preventDefault();
							}}
						>
							Remove
						</Button>
					</li>
				))}
			</ul>
			<Button
				variant="danger"
				size="sm"
				className="mt-3"
				icon={<Trash2 aria-hidden className="size-4" />}
				onClick={() => setConfirming(true)}
			>
				Remove all
			</Button>
			<Dialog
				open={confirming}
				onClose={() => setConfirming(false)}
				title="Remove everything kept from your export?"
				description="This removes it from this device. Your listening history stays, and your Spotify account is not affected."
			>
				<DialogActions>
					<Button variant="ghost" onClick={() => setConfirming(false)}>
						Cancel
					</Button>
					<Button
						variant="danger"
						icon={<Trash2 aria-hidden className="size-4" />}
						onClick={() => {
							setConfirming(false);
							removeParts(owner, ids).then(() => {
								toast("Removed what you kept from your export", { tone: "success" });
								onEmpty();
							}, failed("Couldn't remove it"));
						}}
					>
						Remove all
					</Button>
				</DialogActions>
			</Dialog>
		</section>
	);
}
