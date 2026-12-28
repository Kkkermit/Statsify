import { useId, type ReactNode } from "react";

/** A card of related settings, named by its heading. With an `id`, a link can lead to it (its heading takes focus). */
export function SettingsGroup({ id, title, description, children }: { id?: string; title: string; description?: string; children: ReactNode }) {
	const headingId = useId();
	return (
		<section id={id} aria-labelledby={headingId} className="card p-5 sm:p-6">
			<h2 id={headingId} tabIndex={id ? -1 : undefined} className="text-lg font-bold outline-none">
				{title}
			</h2>
			{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
			{/* Every row is 16 px from its dividers; the first and last sit flush with the card's padding. */}
			<div className="@container mt-5 divide-y divide-line [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">{children}</div>
		</section>
	);
}

/** A setting's name and explanation on the left, its control on the right (stacked where the card is narrow). */
export function SettingRow({ label, description, children }: { label: string; description?: ReactNode; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-3 py-4 @md:flex-row @md:items-center @md:justify-between @md:gap-8">
			<div className="min-w-0">
				<p className="font-medium">{label}</p>
				{description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
			</div>
			{/* Flex, so an inline control (a Segmented row) gets no line of text around it, and with it no extra space below. */}
			<div className="flex shrink-0">{children}</div>
		</div>
	);
}

/** A slider under its name, current value and explanation, set like the other rows. */
export function SliderSetting({ label, value, action, hint, children }: { label: string; value: ReactNode; action?: ReactNode; hint?: ReactNode; children: ReactNode }) {
	return (
		<div className="py-4">
			<div className="flex items-baseline justify-between gap-3">
				<p className="font-medium">{label}</p>
				<span className="flex items-baseline gap-3 text-sm">
					<span className="text-muted tabular-nums">{value}</span>
					{action}
				</span>
			</div>
			{hint ? <p className="mt-0.5 text-sm text-muted">{hint}</p> : null}
			<div className="mt-3">{children}</div>
		</div>
	);
}
