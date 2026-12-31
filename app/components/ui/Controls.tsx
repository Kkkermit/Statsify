import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useScrollMore } from "../../lib/hooks";

export function Select<T extends string>({
	label,
	value,
	options,
	onChange,
	size = "sm",
	className,
}: {
	label: string;
	value: T;
	options: { value: T; label: string }[];
	onChange: (value: T) => void;
	/** As tall as a Segmented or a FilterInput of the same size, to stand beside one. */
	size?: "sm" | "md";
	className?: string;
}) {
	const id = useId();
	return (
		<div className={cn("relative inline-flex min-w-0", className)}>
			<label htmlFor={id} className="sr-only">
				{label}
			</label>
			<select
				id={id}
				value={value}
				onChange={(e) => onChange(e.target.value as T)}
				className={cn(
					"w-full min-w-0 cursor-pointer appearance-none truncate rounded-full border border-line-strong bg-surface-2 py-0 pr-10 pl-4 text-sm font-semibold text-fg transition-colors [color-scheme:dark] hover:border-muted focus-visible:border-fg [[data-scheme=light]_&]:[color-scheme:light]",
					size === "sm" ? "h-10" : "h-11",
				)}
			>
				{options.map((o) => (
					<option key={o.value} value={o.value}>
						{o.label}
					</option>
				))}
			</select>
			<ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted" />
		</div>
	);
}

interface SegmentOption<T extends string> {
	value: T;
	label: ReactNode;
	ariaLabel?: string;
	/** A key that picks this option, as `aria-keyshortcuts` writes it; the tooltip shows it. */
	shortcut?: string;
}

/** One choice of several: a radio group with arrow keys. */
export function Segmented<T extends string>({
	value,
	onChange,
	options,
	label,
	size = "md",
}: {
	value: T;
	onChange: (value: T) => void;
	options: SegmentOption<T>[];
	label: string;
	size?: "sm" | "md";
}) {
	const refs = useRef<(HTMLButtonElement | null)[]>([]);
	const boxRef = useRef<HTMLDivElement>(null);
	// Options can arrive later, pushing the choice out of view.
	useScrollMore(boxRef, `${value} ${options.length}`);
	const onKey = (e: KeyboardEvent, i: number) => {
		const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
		if (!dir) return;
		e.preventDefault();
		const next = (i + dir + options.length) % options.length;
		onChange(options[next].value);
		refs.current[next]?.focus();
	};
	return (
		<div
			ref={boxRef}
			role="radiogroup"
			aria-label={label}
			className="segmented relative isolate inline-flex max-w-full min-w-0 scroll-px-1 overflow-x-auto rounded-full bg-surface-2 p-1 inset-ring inset-ring-line [scrollbar-width:none]"
		>
			{options.map((opt, i) => {
				const selected = opt.value === value;
				return (
					<button
						key={opt.value}
						ref={(el) => {
							refs.current[i] = el;
						}}
						type="button"
						role="radio"
						aria-checked={selected}
						aria-label={opt.ariaLabel}
						aria-keyshortcuts={opt.shortcut}
						// Only to show the key: the visible label already names the option.
						data-tip={opt.shortcut ? (opt.ariaLabel ?? (typeof opt.label === "string" ? opt.label : undefined)) : undefined}
						tabIndex={selected ? 0 : -1}
						onClick={() => onChange(opt.value)}
						onKeyDown={(e) => onKey(e, i)}
						className={cn(
							"shrink-0 rounded-full font-semibold whitespace-nowrap transition-colors duration-200",
							size === "sm" ? "h-8 px-3 text-xs" : "h-9 px-4 text-sm",
							selected ? "bg-fg text-canvas shadow-sm" : "text-muted hover:text-fg",
						)}
					>
						{opt.label}
					</button>
				);
			})}
		</div>
	);
}

/** The switch alone, for a row that names it itself. */
export function Toggle({
	checked,
	onChange,
	small,
	...rest
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	small?: boolean;
} & Omit<ComponentProps<"button">, "onChange" | "className">) {
	const [track, thumb, on] = small ? ["h-6 w-10", "size-4", "translate-x-5"] : ["h-7 w-12", "size-5", "translate-x-6"];
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			onClick={() => onChange(!checked)}
			className={cn(
				"group relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-200 disabled:opacity-40",
				track,
				checked ? "border-transparent bg-accent hover:bg-accent-hover" : "border-line-strong bg-surface-3 hover:border-muted",
			)}
			{...rest}
		>
			<span
				aria-hidden
				className={cn(
					"inline-block rounded-full shadow transition-transform duration-200 ease-out",
					thumb,
					checked ? `${on} bg-accent-ink` : "translate-x-1 bg-fg",
				)}
			/>
		</button>
	);
}

export function Switch({
	checked,
	onChange,
	label,
	description,
	disabled,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	label: string;
	description?: ReactNode;
	disabled?: boolean;
}) {
	const id = useId();
	return (
		<div className="flex items-center justify-between gap-6 py-4">
			<div className="min-w-0">
				<label htmlFor={id} className="block font-medium text-fg">
					{label}
				</label>
				{description ? (
					<p id={`${id}-desc`} className="mt-0.5 text-sm text-muted">
						{description}
					</p>
				) : null}
			</div>
			<Toggle
				id={id}
				checked={checked}
				onChange={onChange}
				disabled={disabled}
				aria-describedby={description ? `${id}-desc` : undefined}
			/>
		</div>
	);
}

const COMMIT_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

export function Slider({
	value,
	onChange,
	min = 0,
	max = 100,
	step = 1,
	label,
	valueText,
	className,
	disabled,
	showThumb,
	onCommit,
	onCancel,
}: {
	value: number;
	onChange: (value: number) => void;
	onCommit?: (value: number) => void;
	/** Ends a drag that counts for nothing. Without it, `onChange` gets the value from before the drag. */
	onCancel?: () => void;
	min?: number;
	max?: number;
	step?: number;
	label: string;
	valueText?: string;
	className?: string;
	disabled?: boolean;
	showThumb?: boolean;
}) {
	const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
	// The nearest step, all a range input can hold. Given a value in between, React takes the difference it
	// finds at the browser's next "change" for the user's, and the seek bar would start a drag that never ends.
	const held = min + Math.max(0, Math.min(Math.round((value - min) / step), Math.floor((max - min) / step))) * step;
	const ref = useRef<HTMLInputElement>(null);
	// Changed since the last commit, and a value key held down.
	const moved = useRef(false);
	const keyHeld = useRef(false);
	const before = useRef(value);
	const commitRef = useRef(onCommit);
	useEffect(() => {
		commitRef.current = onCommit;
	});
	const commit = useCallback(() => {
		if (!moved.current || !ref.current) return;
		moved.current = false;
		commitRef.current?.(Number(ref.current.value));
	}, []);
	// The browser's "change" ends every gesture: a drag let go outside the slider sends no pointerup, a screen
	// reader sends no pointer or key events at all. It also fires on each repeat of a held key, so then the
	// commit waits for the key to come up.
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const onNativeChange = () => {
			if (!keyHeld.current) commit();
		};
		el.addEventListener("change", onNativeChange);
		return () => el.removeEventListener("change", onNativeChange);
	}, [commit]);
	return (
		<input
			ref={ref}
			type="range"
			// Inline, it would sit on a line of text with room below for descenders.
			className={cn("range block w-full", className)}
			style={{ ["--fill" as string]: `${pct}%` }}
			min={min}
			max={max}
			step={step}
			value={held}
			disabled={disabled}
			aria-label={label}
			aria-valuetext={valueText}
			data-always-thumb={showThumb ? "true" : undefined}
			onChange={(e) => {
				moved.current = true;
				onChange(Number(e.target.value));
			}}
			onPointerDown={() => {
				before.current = value;
			}}
			onPointerUp={commit}
			// A finger that scrolls the page from here: the browser has already moved the thumb to it.
			onPointerCancel={() => {
				if (!moved.current) return;
				moved.current = false;
				if (onCancel) onCancel();
				else onChange(before.current);
			}}
			onKeyDown={(e) => {
				if (COMMIT_KEYS.has(e.key)) keyHeld.current = true;
			}}
			onKeyUp={(e) => {
				if (!COMMIT_KEYS.has(e.key)) return;
				keyHeld.current = false;
				commit();
			}}
			onBlur={() => {
				keyHeld.current = false;
				commit();
			}}
		/>
	);
}

export function Kbd({ children }: { children: ReactNode }) {
	return (
		<kbd className="inline-flex min-w-6 items-center justify-center rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 font-sans text-xs font-semibold text-fg">
			{children}
		</kbd>
	);
}

export function Badge({ children, tone = "default", className }: { children: ReactNode; tone?: "default" | "accent"; className?: string }) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
				tone === "accent" && "bg-accent-soft text-accent-text",
				tone === "default" && "bg-surface-2 text-muted",
				className,
			)}
		>
			{children}
		</span>
	);
}
