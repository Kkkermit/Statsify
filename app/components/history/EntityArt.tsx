import { albumCover, type EntityRow } from "../../analytics/entities";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { useArtNearScreen } from "../../media/art";
import { Artwork } from "../media/Artwork";

/** Apart from the details sheet, whose code the pages that list rows would otherwise bring along. */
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
	const { images, ref } = useArtNearScreen(
		row.ref.kind === "artist"
			? { kind: "artist", name: row.name, uri: row.uri }
			: { kind: row.ref.kind, uri: row.uri, image: row.image, album: ds && albumCover(ds, row) },
	);
	// Artists are round, whatever corners are asked for.
	const classes = row.ref.kind === "artist" ? className.replace(/\brounded-\S+/g, "") : className;
	return <Artwork ref={ref} images={images} size={size} round={row.ref.kind === "artist"} className={cn("shrink-0", classes)} />;
}
