import { GripVertical } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Menu } from "../ui/Menu";
import { ALT_KEY_NAME } from "../ui/tips";
import { moveMenuItems } from "./moveMenu";
import { useReorder } from "./useReorder";

export interface ReorderItem {
	key: string;
	label: string;
	icon?: ReactNode;
	/** More controls on its row (a Show switch). */
	extra?: ReactNode;
}

/**
 * A list to put in order: drag a row (mouse or pen), use its menu (Move up, Move down, Move to top,
 * Move to bottom), or press Alt + ↑ / ↓ on any of its controls.
 */
export function ReorderList({
	label,
	items,
	onMove,
}: {
	label: string;
	items: ReorderItem[];
	onMove: (key: string, index: number) => void;
}) {
	const listRef = useRef<HTMLUListElement>(null);
	const hintId = useId();
	const reorder = useReorder({
		listRef,
		keys: items.map((i) => i.key),
		move: onMove,
		nameOf: (key) => items.find((i) => i.key === key)?.label ?? key,
	});
	return (
		<>
			<p id={hintId} className="sr-only">
				Drag to reorder, use the options menu, or press {ALT_KEY_NAME} with the up or down arrow.
			</p>
			<ul ref={listRef} aria-label={label} className="space-y-1.5 select-none" {...reorder.listProps}>
				{items.map((item, i) => (
					<li
						key={item.key}
						{...reorder.itemProps(item.key)}
						className={cn(
							"flex min-h-12 cursor-grab items-center gap-3 rounded-xl border bg-surface-2 py-1 pr-1 pl-3 active:cursor-grabbing",
							reorder.dragging === item.key ? "border-accent-text shadow-pop" : "border-line",
						)}
					>
						<GripVertical aria-hidden className="size-4 shrink-0 text-muted" />
						{item.icon ? (
							<span aria-hidden className="text-muted [&_svg]:size-4">
								{item.icon}
							</span>
						) : null}
						<span className="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]">{item.label}</span>
						{item.extra}
						<Menu
							label={`Options for ${item.label}`}
							buttonProps={{ "aria-describedby": hintId, "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown" }}
							items={moveMenuItems(reorder, item.key, i, items.length)}
						/>
					</li>
				))}
			</ul>
		</>
	);
}
