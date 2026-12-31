import { Music2, User } from "lucide-react";
import { useEffect, useState, type RefCallback } from "react";
import { cn } from "../../lib/cn";
import { pickImage } from "../../lib/images";
import { onAnsweredAgain } from "../../spotify/again";
import type { SpotifyImage } from "../../spotify/types";

/** A rounding class without a variant: "rounded-2xl", not only "md:rounded-2xl". */
const OWN_ROUNDING = /(^|\s)rounded(-\S+)?(?=\s|$)/;

/** Covers shown this session don't fade in again. */
const shown = new Set<string>();

export function Artwork({
	ref,
	images,
	size,
	alt = "",
	round,
	className,
	priority,
}: {
	ref?: RefCallback<Element>;
	images: SpotifyImage[] | undefined;
	/** In CSS px: picks the 64, 300 or 640 px variant. */
	size: number;
	alt?: string;
	round?: boolean;
	className?: string;
	priority?: boolean;
}) {
	const src = pickImage(images, size);
	// Per URL: the same slot often shows another picture next.
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	useEffect(() => (failedSrc === null ? undefined : onAnsweredAgain(() => setFailedSrc(null))), [failedSrc]);
	const [loaded, setLoaded] = useState(() => src !== undefined && shown.has(src));
	// Instead of the default rounding, not beside it: cn() doesn't merge, and the later rule in the stylesheet
	// would win.
	const shape = OWN_ROUNDING.test(className ?? "") ? null : round ? "rounded-full" : size >= 120 ? "rounded-xl" : "rounded-md";
	if (!src || failedSrc === src) {
		return (
			<div ref={ref} aria-hidden={alt ? undefined : true} role={alt ? "img" : undefined} aria-label={alt || undefined} className={cn("grid shrink-0 place-items-center bg-surface-3 text-subtle", shape, className)}>
				{round ? <User className="size-2/5" /> : <Music2 className="size-2/5" />}
			</div>
		);
	}
	return (
		<img
			ref={ref}
			src={src}
			alt={alt}
			loading={priority ? "eager" : "lazy"}
			decoding="async"
			draggable={false}
			onLoad={() => {
				shown.add(src);
				setLoaded(true);
			}}
			onError={() => setFailedSrc(src)}
			className={cn("shrink-0 bg-surface-3 object-cover transition-opacity duration-300", loaded ? "opacity-100" : "opacity-0", shape, className)}
		/>
	);
}

export function Equalizer({ playing = true, className }: { playing?: boolean; className?: string }) {
	return (
		<span aria-hidden className={cn("inline-flex h-3.5 items-end gap-[2px]", className)}>
			{[0, 1, 2, 3].map((i) => (
				<span
					key={i}
					className={cn("w-[3px] origin-bottom rounded-full bg-accent", playing ? "animate-eq" : "scale-y-50")}
					style={{ height: "100%", animationDelay: `${i * -0.22}s`, animationDuration: `${0.9 + i * 0.15}s` }}
				/>
			))}
		</span>
	);
}

export function ExplicitBadge() {
	return (
		<span data-tip="Explicit" className="inline-grid size-4 shrink-0 place-items-center rounded-[3px] bg-muted text-[9px] font-bold text-canvas">
			<span aria-hidden>E</span>
			<span className="sr-only">Explicit</span>
		</span>
	);
}
