import { albumCover, type EntityRow } from "../../analytics/entities";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { useArt } from "../../media/art";
import { Artwork } from "../media/Artwork";

/**
 * Small picture for a row of any history list or the details sheet. A module of its own: the
 * pages that list rows would otherwise bring the whole sheet's code with them at start-up.
 */
export function EntityArt({
	row,
	size = 40,
	className = "size-10 rounded-md",
}: {
	row: Pick<EntityRow, "ref" | "uri" | "image" | "name">;
	size?: number;
	className?: string;
}) {
	const ds = useHistory((s) => s.dataset);
	const images = useArt(
		row.ref.kind === "artist"
			? { kind: "artist", name: row.name, uri: row.uri }
			: { kind: row.ref.kind, uri: row.uri, image: row.image, album: ds && albumCover(ds, row) },
	);
	// Artists are round: drop any corner class meant for covers.
	const classes = row.ref.kind === "artist" ? className.replace(/\brounded-\S+/g, "") : className;
	return <Artwork images={images} size={size} round={row.ref.kind === "artist"} className={cn("shrink-0", classes)} />;
}
