import { NavLink } from "react-router";
import { prefetchOnIntent } from "../../routes";
import { useNavPrefs } from "../../settings/layout";
import { arrangeNav } from "../layout/nav";
import { Section } from "../ui/Layout";
import type { WidgetProps } from "./registry";

/** Every page of the sidebar but the Overview, in the sidebar's order (pages hidden from it left out), as big targets. */
export function QuickLinksWidget({ widget }: WidgetProps) {
	const { order, hidden } = useNavPrefs();
	const links = arrangeNav(order, hidden).filter((n) => n.to !== "/");
	return (
		<Section id={widget.id} title="Quick links">
			<div className="@container">
				<ul aria-label="Pages" className="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-5">
					{links.map(({ to, label, icon: Icon }) => (
						<li key={to}>
							<NavLink
								to={to}
								{...prefetchOnIntent(to)}
								className="card card-interactive flex h-full min-h-14 items-center gap-3 px-4 py-3 text-sm font-semibold text-fg"
							>
								<Icon aria-hidden className="size-5 shrink-0 text-accent-text" />
								<span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
							</NavLink>
						</li>
					))}
				</ul>
			</div>
		</Section>
	);
}
