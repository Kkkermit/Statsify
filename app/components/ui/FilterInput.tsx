import { Search } from "lucide-react";
import { cn } from "../../lib/cn";

/** `className` adds to its box: an override needs "!", as in "sm:!w-full". */
export function FilterInput({
	value,
	onChange,
	label,
	placeholder,
	className,
	focusOnOpen,
}: {
	value: string;
	onChange: (v: string) => void;
	label: string;
	placeholder: string;
	className?: string;
	focusOnOpen?: boolean;
}) {
	return (
		<label
			className={cn(
				"flex h-11 w-full max-w-full items-center gap-2 rounded-full border border-line-strong bg-surface-2 px-4 transition-colors focus-within:border-fg sm:w-80",
				className,
			)}
		>
			<Search aria-hidden className="size-4 shrink-0 text-muted" />
			<span className="sr-only">{label}</span>
			<input
				type="search"
				value={value}
				onChange={(e) => onChange(e.target.value)}
				placeholder={placeholder}
				data-autofocus={focusOnOpen || undefined}
				className="min-w-0 flex-1 bg-transparent text-sm placeholder:text-subtle focus:outline-none"
			/>
		</label>
	);
}
