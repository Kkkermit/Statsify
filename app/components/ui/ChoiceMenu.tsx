import { Check } from "lucide-react";
import { Fragment, type ComponentProps } from "react";
import { cn } from "../../lib/cn";
import { Menu, MENU_ITEM, type MenuItem } from "./Menu";

/** Consecutive items with the same group, together. */
function grouped(items: MenuItem[]): { group?: string; items: MenuItem[] }[] {
	const out: { group?: string; items: MenuItem[] }[] = [];
	for (const item of items) {
		const last = out.at(-1);
		if (last && last.group === item.group) last.items.push(item);
		else out.push({ group: item.group, items: [item] });
	}
	return out;
}

function Choices({ items, pick, id }: { items: MenuItem[]; pick: (item: MenuItem) => void; id: string }) {
	return grouped(items).map(({ group, items: members }, i) => {
		const buttons = members.map((item) => (
			<button
				key={item.label}
				type="button"
				role={item.kind ? `menuitem${item.kind}` : "menuitem"}
				aria-checked={item.kind ? Boolean(item.checked) : undefined}
				disabled={item.disabled}
				onClick={(e) => {
					e.stopPropagation();
					pick(item);
				}}
				className={MENU_ITEM}
			>
				{item.icon ? (
					<span aria-hidden className="text-muted [&_svg]:size-4">
						{item.icon}
					</span>
				) : null}
				<span className="min-w-0 flex-1 truncate">{item.label}</span>
				{item.kind ? (
					<Check aria-hidden className={cn("size-4 shrink-0 text-accent-text", !item.checked && "invisible")} />
				) : null}
			</button>
		));
		if (!group)
			return (
				<Fragment key={i}>
					{i > 0 ? <div role="separator" className="my-1.5 border-t border-line" /> : null}
					{buttons}
				</Fragment>
			);
		const labelId = `${id}-g${i}`;
		return (
			<div key={i} role="group" aria-labelledby={labelId} className={cn(i > 0 && "mt-1.5 border-t border-line pt-1.5")}>
				<p id={labelId} className="px-3 pt-1 pb-0.5 text-xs font-semibold text-muted">
					{group}
				</p>
				{buttons}
			</div>
		);
	});
}

/**
 * A `Menu` that offers choices as well as actions: items with `kind: "radio"` or `"checkbox"` are
 * read out as `menuitemradio` / `menuitemcheckbox` with their state (`checked`, a tick), and items
 * next to each other with the same `group` sit together under it, as a labelled group; a plain
 * action after a group is set apart from it. Its own file, so the code loads with the pages that
 * offer choices (View options, customise mode), not at start-up.
 */
export function ChoiceMenu(props: Omit<ComponentProps<typeof Menu>, "Items">) {
	return <Menu {...props} Items={Choices} />;
}
