import { forwardRef, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";

type Variant = "primary" | "ghost" | "outline" | "danger";
type Size = "sm" | "md" | "lg";

const base =
	"inline-flex items-center justify-center gap-2 font-semibold select-none rounded-full transition-[background-color,color,border-color,transform,box-shadow] duration-200 ease-out active:scale-[0.97] disabled:opacity-50 disabled:active:scale-100";

const variants: Record<Variant, string> = {
	primary: "bg-accent text-accent-ink hover:bg-accent-hover hover:shadow-glow",
	ghost: "text-muted hover:text-fg hover:bg-surface-2",
	outline: "border border-line-strong text-fg hover:border-fg hover:bg-surface-2",
	danger: "border border-danger/50 text-danger hover:bg-danger/10",
};

const sizes: Record<Size, string> = {
	sm: "px-4 text-sm",
	md: "px-5 text-sm",
	lg: "px-7 text-base",
};

const oneLine: Record<Size, string> = { sm: "h-9", md: "h-11", lg: "h-13" };
const wrapping: Record<Size, string> = { sm: "min-h-9 py-1.5", md: "min-h-11 py-2", lg: "min-h-13 py-2.5" };

interface Look {
	variant?: Variant;
	size?: Size;
	icon?: ReactNode;
	/** Let a label too long for a small phone take a second line. */
	wrap?: boolean;
}

const look = ({ variant = "primary", size = "md", wrap }: Look, className?: string) =>
	cn(base, variants[variant], sizes[size], wrap ? wrapping[size] : cn("whitespace-nowrap", oneLine[size]), className);

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & Look;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
	{ variant, size, icon, wrap, className, children, type = "button", ...rest },
	ref,
) {
	return (
		<button ref={ref} type={type} className={look({ variant, size, wrap }, className)} {...rest}>
			{icon}
			{children}
		</button>
	);
});

export function ButtonLink({
	variant,
	size,
	icon,
	wrap,
	className,
	children,
	...rest
}: ComponentProps<typeof Link> & Look) {
	return (
		<Link className={look({ variant, size, wrap }, className)} {...rest}>
			{icon}
			{children}
		</Link>
	);
}

/** An outlined round button beside a Segmented, Select or FilterInput of size `md`, as tall as they are. It needs a text colour. */
export const ROUND_OUTLINE =
	"grid size-11 shrink-0 place-items-center rounded-full border border-line-strong transition-[background-color,color,border-color,transform] duration-200 hover:border-fg hover:bg-surface-2 hover:text-fg active:scale-95";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	label: string;
	size?: "sm" | "md" | "lg";
	active?: boolean;
	tone?: "default" | "solid";
}

const iconSizes = { sm: "size-8", md: "size-10", lg: "size-12" };

/** Icon only: `label` is its accessible name and its tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
	{ label, size = "md", active, tone = "default", className, children, type = "button", ...rest },
	ref,
) {
	return (
		<button
			ref={ref}
			type={type}
			aria-label={label}
			data-tip={label}
			className={cn(
				"relative inline-grid place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-90 disabled:opacity-40 disabled:active:scale-100 aria-disabled:opacity-40 aria-disabled:active:scale-100",
				iconSizes[size],
				tone === "solid"
					? "bg-fg text-canvas hover:scale-105"
					: active
						? "text-accent-text hover:bg-surface-2"
						: "text-muted hover:text-fg hover:bg-surface-2",
				className,
			)}
			{...rest}
		>
			{children}
			{active && tone !== "solid" ? (
				<span aria-hidden className="absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-accent" />
			) : null}
		</button>
	);
});
