import { House } from "lucide-react";
import { cn } from "../../lib/cn";
import { toast } from "../../lib/notify";
import { useShelf } from "../../library/shelf";
import { HOME, setStart, useStart } from "../../settings/start";
import { Menu, type MenuItem } from "../ui/Menu";

export interface StartItem {
	kind: "playlist" | "album" | "artist";
	id: string;
	name: string;
}

/** None until the account is known: the start page belongs to it. */
function useStartHere(item: StartItem | null): MenuItem | null {
	const start = useStart();
	const { account } = useShelf();
	if (!item || !account) return null;
	const here = start.kind === item.kind && start.id === item.id && start.account === account;
	return {
		label: here ? "Stop opening Statsify here" : "Open Statsify here",
		icon: <House />,
		onSelect: () => {
			setStart(here ? HOME : { ...item, account });
			toast(here ? "Statsify will open on Overview" : `Statsify will open on ${item.name}`, { tone: "success" });
		},
	};
}

/** The ⋯ menu in a playlist's, album's or artist's header; `actions` come before its own. */
export function ItemMenu({ item, actions = [], className }: { item: StartItem | null; actions?: MenuItem[]; className?: string }) {
	const startHere = useStartHere(item);
	const items = startHere ? [...actions, startHere] : actions;
	if (!item || !items.length) return null;
	return (
		<Menu
			plain
			label={`More options for ${item.name}`}
			items={items}
			className={cn(
				"grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg aria-expanded:bg-surface-2 aria-expanded:text-fg",
				className,
			)}
		/>
	);
}
