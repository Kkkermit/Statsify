import { Play } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { usePlayer } from "../../player/store";
import { usePressed } from "../../player/usePressed";
import type { SpotifyImage } from "../../spotify/types";
import { Artwork } from "../media/Artwork";
import { PressIcon } from "../player/PressIcon";
import { IconButton } from "../ui/Button";

/** An album in a widget's list. A missing link or `facts` entry is left out. */
export function AlbumRow({
	album,
	rank,
	facts,
}: {
	album: { id: string; name: string; uri: string; images: SpotifyImage[] };
	rank?: number;
	facts: ReactNode[];
}) {
	const playContext = usePlayer((s) => s.playContext);
	const [pressed, press] = usePressed();
	return (
		<li className="relative flex items-center gap-3 rounded-xl p-2 hover:bg-surface-2 has-[[data-row-link]:focus-visible]:bg-surface-2 has-[[data-row-link]:focus-visible]:outline-2 has-[[data-row-link]:focus-visible]:outline-offset-[-2px] has-[[data-row-link]:focus-visible]:outline-accent-text">
			{rank ? <span className="w-5 shrink-0 text-right text-sm text-subtle tabular-nums">{rank}</span> : null}
			<Artwork images={album.images} size={48} className="size-12 shrink-0 rounded-lg" />
			<div className="min-w-0 flex-1">
				{album.id ? (
					<Link
						to={`/album/${album.id}`}
						data-row-link
						className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
					>
						{album.name}
					</Link>
				) : (
					<p className="truncate font-semibold text-fg">{album.name}</p>
				)}
				<p className="-my-0.5 truncate py-0.5 text-sm text-muted">
					{facts.filter(Boolean).map((fact, i) => (
						<Fragment key={i}>
							{i ? " · " : null}
							{fact}
						</Fragment>
					))}
				</p>
			</div>
			{album.uri ? (
				<IconButton label={`Play ${album.name}`} className="z-10 shrink-0" aria-busy={pressed !== null || undefined} onClick={() => press("", () => void playContext(album.uri))}>
					<PressIcon working={pressed !== null}>
						<Play aria-hidden className="size-4 fill-current" />
					</PressIcon>
				</IconButton>
			) : null}
		</li>
	);
}
