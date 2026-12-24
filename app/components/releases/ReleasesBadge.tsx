import { useReleasesSummary } from "../../releases/summary";

/**
 * The New releases link's count of releases new to the user: part of its name ("New releases,
 * 3 new"), shown as a count beside the label, or as a dot on the icon where only icons show (the
 * narrow sidebar, a phone tab). Nothing until the releases code has loaded (the page, the widget
 * or the daily check).
 */
export function ReleasesBadge({ compact }: { compact: boolean }) {
	const unseen = useReleasesSummary((s) => s.unseen);
	if (unseen <= 0) return null;
	return (
		<>
			<span className="sr-only">, {unseen > 9 ? "more than 9" : unseen} new</span>
			{compact ? (
				// In a contrast theme a background is painted over in the Canvas colour: the dot keeps the text colour.
				<span
					aria-hidden
					className="absolute top-2 right-2 size-2 rounded-full bg-accent ring-2 ring-surface forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none"
				/>
			) : (
				<span
					aria-hidden
					className="ml-auto min-w-5 rounded-full bg-accent px-1.5 text-center text-xs leading-5 font-bold text-accent-ink tabular-nums"
				>
					{unseen > 9 ? "9+" : unseen}
				</span>
			)}
		</>
	);
}
