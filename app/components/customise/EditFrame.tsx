import { EyeOff, GripVertical, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ChoiceMenu } from "../ui/ChoiceMenu";
import type { MenuItem } from "../ui/Menu";
import { moveMenuItems } from "./moveMenu";
import type { useReorder } from "./useReorder";

export interface EditFrameProps {
	/** The item's key in its list (`useReorder`). */
	itemKey: string;
	/** What it's called: on its header, and in its menu's name ("Options for Top tracks"). */
	name: string;
	index: number;
	count: number;
	reorder: ReturnType<typeof useReorder>;
	/** "Remove" for a widget (it can be added again), "Hide" for a section (it waits in the Hidden tray). */
	removeLabel: "Remove" | "Hide";
	onRemove: () => void;
	/** Its own choices (Width, Rows, Range), between the moves and Remove. */
	options?: MenuItem[];
	/** The id of the text that says how to move it. */
	hintId: string;
	className?: string;
	/** The item itself, shown as it will look but out of reach (inert) while it's being laid out. */
	children: ReactNode;
}

/**
 * One item of a page in customise mode. Its header is the handle to drag it by (mouse or pen), and
 * holds its one menu: Move up, Move down, Move to top, Move to bottom, its own options, and Remove
 * or Hide. Alt + ↑ / ↓ on the menu button moves it one place. The item below it is a preview that
 * takes no clicks and no focus.
 */
export function EditFrame({
	itemKey,
	name,
	index,
	count,
	reorder,
	removeLabel,
	onRemove,
	options = [],
	hintId,
	className,
	children,
}: EditFrameProps) {
	const items: MenuItem[] = [
		...moveMenuItems(reorder, itemKey, index, count),
		...options,
		{ label: removeLabel, icon: removeLabel === "Hide" ? <EyeOff /> : <Trash2 />, onSelect: onRemove },
	];
	return (
		<li
			{...reorder.itemProps(itemKey)}
			className={cn(
				"min-w-0 rounded-2xl border-2 border-dashed p-2 transition-[border-color,box-shadow] duration-150",
				reorder.dragging === itemKey ? "border-accent-text shadow-pop" : "border-line-strong",
				className,
			)}
		>
			<div
				data-drag-handle
				className="flex min-h-11 cursor-grab items-center gap-2 rounded-xl bg-surface-2 py-1 pr-1 pl-3 active:cursor-grabbing"
			>
				<GripVertical aria-hidden className="size-4 shrink-0 text-muted" />
				<span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
				<ChoiceMenu
					label={`Options for ${name}`}
					items={items}
					buttonProps={{ "aria-describedby": hintId, "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown" }}
				/>
			</div>
			<div inert className="mt-3">
				{children}
			</div>
		</li>
	);
}
