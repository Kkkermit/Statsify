import type { DatedText } from "../../accountData/types";
import { formatDate } from "../../lib/format";

/** What someone wrote or asked for, with when under it. */
export function Texts({ items, label }: { items: (DatedText & { meta: string | null })[]; label?: string }) {
	return (
		<ul aria-label={label} className="grid grid-cols-1 gap-4">
			{items.map((t, i) => (
				<li key={i}>
					<p className="max-w-3xl text-sm leading-relaxed break-words text-fg">{t.text}</p>
					{t.meta || t.at !== null ? (
						<p className="mt-0.5 text-xs break-words text-muted">
							{[t.meta, t.at === null ? null : formatDate(t.at)].filter(Boolean).join(" · ")}
						</p>
					) : null}
				</li>
			))}
		</ul>
	);
}
