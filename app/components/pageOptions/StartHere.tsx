import { House } from "lucide-react";
import { cn } from "../../lib/cn";
import { toast } from "../../lib/notify";
import { useShelf } from "../../library/shelf";
import { HOME, setStart, useStart } from "../../settings/start";
import { Menu, type MenuItem } from "../ui/Menu";

/** A playlist, album or artist Statsify can open on. */
export interface StartItem {
	kind: "playlist" | "album" | "artist";
	id: string;
	name: string;
}

/**
 * "Open Statsify here" for an item's ⋯ menu, or "Stop opening Statsify here" once it does (as in a
 * pin's menu). None until the account is known: the start page belongs to it.
 */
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

/** The ⋯ menu in a playlist's, album's or artist's header. */
export function ItemMenu({ item, className }: { item: StartItem | null; className?: string }) {
	const startHere = useStartHere(item);
	if (!item || !startHere) return null;
	return (
		<Menu
			plain
			label={`More options for ${item.name}`}
			items={[startHere]}
			className={cn(
				"grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg aria-expanded:bg-surface-2 aria-expanded:text-fg",
				className,
			)}
		/>
	);
}
