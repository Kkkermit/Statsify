import { useId, type ReactNode } from "react";

export function SettingsGroup({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
	const headingId = useId();
	return (
		<section aria-labelledby={headingId} className="card p-5 sm:p-6">
			<h2 id={headingId} className="text-lg font-bold">
				{title}
			</h2>
			{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
			<div className="@container mt-5 divide-y divide-line [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">{children}</div>
		</section>
	);
}

export function SettingRow({ label, description, children }: { label: string; description?: ReactNode; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-3 py-4 @md:flex-row @md:items-center @md:justify-between @md:gap-8">
			<div className="min-w-0">
				<p className="font-medium">{label}</p>
				{description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
			</div>
			{/* Flex: an inline control would get a line of text's space around it. */}
			<div className="flex shrink-0">{children}</div>
		</div>
	);
}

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
