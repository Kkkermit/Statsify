import { Fragment } from "react";
import { Link } from "react-router";
import type { ArtistRef } from "../../spotify/types";

/** An album's first two artists, each a link above the one that covers its card. A song's artists are `ArtistLinks`. */
export function ArtistNames({ artists }: { artists: readonly ArtistRef[] }) {
	const linked = artists.filter((a) => a.id).slice(0, 2);
	if (!linked.length) return artists[0]?.name ?? null;
	return linked.map((a, i) => (
		<Fragment key={a.id}>
			{i > 0 ? ", " : null}
			{/* 24 px high (WCAG 2.5.8) on a 20 px line, its ring drawn inside: the line cuts long names. */}
			<Link
				to={`/artist/${a.id}`}
				className="relative z-10 -my-0.5 inline-block max-w-full min-w-6 truncate align-bottom leading-6 hover:text-fg hover:underline focus-visible:outline-offset-[-2px]"
			>
				{a.name}
			</Link>
		</Fragment>
	));
}

export function AlbumFacts({ artists, year }: { artists: readonly ArtistRef[]; year: number | null }) {
	return (
		<>
			<ArtistNames artists={artists} />
			{artists.length && year ? " · " : null}
			{year}
		</>
	);
}
