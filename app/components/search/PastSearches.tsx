import { useDeferredValue, useMemo } from "react";
import { searchTerms } from "../../accountData/insights";
import { useKeptData } from "../../accountData/store";

const SHOWN = 6;

/**
 * The searches made most on Spotify, from those kept from an export: under the empty Search page's
 * words, where nothing moves as they come.
 */
export default function PastSearches({ onPick }: { onPick: (query: string) => void }) {
	const searches = useKeptData().data?.parts.searches?.searches;
	// Counted once the page has drawn: tens of thousands take a moment.
	const ready = useDeferredValue(searches, undefined);
	const terms = useMemo(() => searchTerms(ready ?? [], SHOWN).filter((t) => t.count > 1), [ready]);
	if (!terms.length) return null;
	return (
		<section aria-labelledby="past-searches-heading" className="mx-auto max-w-2xl text-center">
			<h2 id="past-searches-heading" className="text-sm font-semibold text-muted">
				You search for most
			</h2>
			<ul className="mt-3 flex flex-wrap justify-center gap-2">
				{terms.map(({ text }) => (
					<li key={text} className="max-w-full">
						<button
							type="button"
							onClick={() => onPick(text)}
							className="block h-9 max-w-full truncate rounded-full border border-line-strong px-4 text-sm font-semibold transition-colors hover:border-fg hover:bg-surface-2"
						>
							{text}
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}
