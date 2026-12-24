import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine } from "lucide-react";
import type { MenuItem } from "../ui/Menu";
import type { useReorder } from "./useReorder";

/** Move up, Move down, Move to top and Move to bottom, for the item at `index` of `count`: the single-click way to do what dragging does (WCAG 2.5.7). */
export function moveMenuItems(
	reorder: Pick<ReturnType<typeof useReorder>, "moveTo">,
	key: string,
	index: number,
	count: number,
): MenuItem[] {
	const last = count - 1;
	return [
		{ label: "Move up", icon: <ArrowUp />, onSelect: () => reorder.moveTo(key, "up"), disabled: index === 0 },
		{ label: "Move down", icon: <ArrowDown />, onSelect: () => reorder.moveTo(key, "down"), disabled: index === last },
		{ label: "Move to top", icon: <ArrowUpToLine />, onSelect: () => reorder.moveTo(key, 0), disabled: index === 0 },
		{
			label: "Move to bottom",
			icon: <ArrowDownToLine />,
			onSelect: () => reorder.moveTo(key, last),
			disabled: index === last,
		},
	];
}
