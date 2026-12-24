import { Folder as FolderIcon, ListMusic, Pin } from "lucide-react";
import { Link } from "react-router";
import { useShelf } from "../../library/shelf";
import { pluralize } from "../../lib/format";
import { prefetchOnIntent } from "../../routes";
import { Artwork } from "../media/Artwork";
import { ButtonLink } from "../ui/Button";
import { EmptyState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import type { WidgetProps } from "./registry";

/** The playlists and folders pinned in the sidebar (kept on this device, so no request), a click away on the Overview too. */
export function PinnedWidget({ widget }: WidgetProps) {
	const shelf = useShelf();
	const pins = shelf.pins.flatMap((pin) => {
		if (pin.kind === "playlist") {
			const label = shelf.labels[pin.id];
			return [
				{
					key: `playlist:${pin.id}`,
					to: `/playlist/${pin.id}`,
					page: "/playlist/",
					name: label?.name ?? "Playlist",
					sub: "Playlist",
					image: label?.image,
				},
			];
		}
		const folder = shelf.folders.find((f) => f.id === pin.id);
		return folder
			? [
					{
						key: `folder:${folder.id}`,
						to: `/library?folder=${encodeURIComponent(folder.id)}`,
						page: "/library",
						name: folder.name,
						sub: `Folder · ${pluralize(folder.playlists.length, "playlist")}`,
						image: undefined,
						folder: true,
					},
				]
			: [];
	});
	return (
		<Section id={widget.id} title="Pinned" description="Your pinned playlists and folders">
			{/* The shelf belongs to an account: known once Spotify has said who is signed in. */}
			{!shelf.account ? (
				<div className="card p-2">
					<SkeletonRows rows={2} />
				</div>
			) : !pins.length ? (
				<EmptyState
					icon={<Pin />}
					title="Nothing pinned yet"
					className="card !py-8"
					action={
						<ButtonLink to="/library" variant="outline" size="sm">
							Open your library
						</ButtonLink>
					}
				>
					Pin a playlist or folder from its ⋯ menu, and it's here and in the sidebar.
				</EmptyState>
			) : (
				<ul className="card grid grid-cols-1 gap-1 p-2">
					{pins.map((p) => (
						<li key={p.key}>
							<Link
								to={p.to}
								{...prefetchOnIntent(p.page)}
								className="flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2"
							>
								{p.image ? (
									<Artwork
										images={[{ url: p.image, width: null, height: null }]}
										size={48}
										alt=""
										className="size-12 shrink-0 rounded-lg"
									/>
								) : (
									<span
										aria-hidden
										className="grid size-12 shrink-0 place-items-center rounded-lg bg-surface-3 text-accent-text [&_svg]:size-5"
									>
										{"folder" in p ? <FolderIcon /> : <ListMusic />}
									</span>
								)}
								<span className="min-w-0 flex-1">
									<span className="block truncate font-semibold text-fg">{p.name}</span>
									<span className="block truncate text-sm text-muted">{p.sub}</span>
								</span>
							</Link>
						</li>
					))}
				</ul>
			)}
		</Section>
	);
}
