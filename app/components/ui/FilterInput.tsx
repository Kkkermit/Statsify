import { Search, X } from "lucide-react";
import { useRef } from "react";
import { cn } from "../../lib/cn";

/** `className` adds to its box: an override needs "!", as in "sm:!w-full". */
export function FilterInput({
	value,
	onChange,
	label,
	placeholder,
	size = "md",
	className,
	focusOnOpen,
}: {
	value: string;
	onChange: (v: string) => void;
	label: string;
	placeholder: string;
	/** As tall as a Segmented or a Select of the same size, to stand beside one. */
	size?: "sm" | "md";
	className?: string;
	focusOnOpen?: boolean;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	return (
		<label
			className={cn(
				"flex w-full max-w-full cursor-text items-center gap-2 rounded-full border border-line-strong bg-surface-2 pr-1.5 pl-4 field-focus transition-colors not-focus-within:hover:border-muted sm:w-80",
				size === "sm" ? "h-10" : "h-11",
				className,
			)}
		>
			<Search aria-hidden className="size-4 shrink-0 text-muted" />
			<input
				ref={inputRef}
				type="search"
				// Named here because its label holds the button too: "Filter songs Clear filter".
				aria-label={label}
				value={value}
				onChange={(e) => onChange(e.target.value)}
				placeholder={placeholder}
				data-autofocus={focusOnOpen || undefined}
				className="min-w-0 flex-1 bg-transparent text-sm text-ellipsis text-fg placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
			/>
			{value ? (
				<button
					type="button"
					aria-label="Clear filter"
					data-tip="Clear filter"
					onClick={() => {
						onChange("");
						// The button goes with the text, and would take focus with it.
						inputRef.current?.focus();
					}}
					className="grid size-7 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-3 hover:text-fg"
				>
					<X aria-hidden className="size-4" />
				</button>
			) : null}
		</label>
	);
}
