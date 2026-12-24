import { useVirtualizer } from "@tanstack/react-virtual";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { Track } from "../../spotify/types";
import { ScrollContext } from "./scroll";
import { TrackRow, type Density, type TrackRowProps } from "./TrackRow";

/** A song row's height in px, as TrackRow draws it (`h-16`, or `h-12` when compact). */
const rowHeight = (density: Density = "comfortable"): number => (density === "compact" ? 48 : 64);

export interface VirtualRowsProps {
	tracks: Track[];
	row: (track: Track, index: number) => TrackRowProps;
	density?: Density;
}

/**
 * The rows of a long song list near the screen, measured against the main scroll pane, so a
 * 10,000-song playlist keeps about 20 rows in the page.
 */
export default function VirtualRows({ tracks, row, density }: VirtualRowsProps) {
	const height = rowHeight(density);
	const scrollRef = useContext(ScrollContext);
	const listRef = useRef<HTMLDivElement>(null);
	const [margin, setMargin] = useState(0);

	useLayoutEffect(() => {
		const el = listRef.current;
		const scroller = scrollRef?.current;
		if (!el || !scroller) return;
		const measure = () => {
			const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
			setMargin((m) => (Math.abs(m - offset) > 1 ? offset : m));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(scroller);
		// The page too: anything above the list growing or shrinking (a stats panel, a header
		// image) moves where the list starts, and the virtualiser must know.
		if (scroller.firstElementChild) ro.observe(scroller.firstElementChild);
		return () => ro.disconnect();
	}, [scrollRef]);

	// eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is designed to be called every render
	const virtualizer = useVirtualizer({
		count: tracks.length,
		getScrollElement: () => scrollRef?.current ?? null,
		estimateSize: () => height,
		overscan: 8,
		scrollMargin: margin,
	});
	// Sizes are only estimated (rows are never measured): a new density places every row again.
	const placed = useRef(height);
	useLayoutEffect(() => {
		if (placed.current === height) return;
		placed.current = height;
		virtualizer.measure();
	}, [height, virtualizer]);

	return (
		<div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
			{virtualizer.getVirtualItems().map((item) => {
				const track = tracks[item.index];
				return (
					<div
						key={item.key}
						role="presentation"
						style={{
							position: "absolute",
							top: 0,
							left: 0,
							right: 0,
							height,
							transform: `translateY(${item.start - margin}px)`,
						}}
					>
						<TrackRow {...row(track, item.index)} rowIndex={item.index + 1} />
					</div>
				);
			})}
		</div>
	);
}
