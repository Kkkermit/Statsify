import { useReleasesSummary } from "../../releases/summary";

/**
 * The New releases link's count of releases new to the user: part of its name ("New releases,
 * 3 new"), a count beside the label, and a dot on the icon while the sidebar shows icons only.
 * Nothing until the releases code has loaded (the page, the widget or the daily check).
 */
export function ReleasesBadge() {
	const unseen = useReleasesSummary((s) => s.unseen);
	if (unseen <= 0) return null;
	const count = unseen > 9 ? "9+" : String(unseen);
	return (
		<>
			<span className="sr-only">, {unseen > 9 ? "more than 9" : unseen} new</span>
			<span
				aria-hidden
				className="ml-auto hidden min-w-5 rounded-full bg-accent px-1.5 text-center text-xs leading-5 font-bold text-accent-ink tabular-nums lg:group-data-[collapsed=false]/side:inline-block"
			>
				{count}
			</span>
			<span
				aria-hidden
				className="absolute top-2 right-2 size-2 rounded-full bg-accent ring-2 ring-surface lg:group-data-[collapsed=false]/side:hidden"
			/>
		</>
	);
}
