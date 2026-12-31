/** The top lists of Spotify's own recaps: Wrapped's years, and Sound Capsule's weeks and months. */
import { useNavigate } from "react-router";
import { withName } from "../../accountData/insights";
import type { RecapEntry } from "../../accountData/types";
import type { Range } from "../../analytics/history";
import { listeningFormat, pluralize } from "../../lib/format";
import { useLinkNames } from "../../media/art";
import { useNearScreen } from "../../media/nearScreen";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList } from "../charts/Charts";
import { EntityArt } from "../history/EntityArt";
import { MoreRows } from "../history/MoreRows";
import { openEntity } from "../history/sheetStore";
import { LinkArt } from "../history/SongRows";
import type { ExportInsightsData } from "./exportInsightsData";
import { searchFor, useOpen } from "./exportShared";

type RecapKind = "song" | "artist" | "album" | "genre";

interface RecapListProps {
	title: string;
	description?: string;
	kind: RecapKind;
	entries: RecapEntry[];
	data: ExportInsightsData;
	/** The recap's time: the details show its totals, and an entry that is a name alone is looked for in it. */
	range?: Range & { label: string };
}

export function RecapList(props: RecapListProps) {
	const { title, description, entries } = props;
	return (
		<ChartFrame title={title} description={description}>
			<MoreRows count={entries.length} first={5} step={10} what={title.toLowerCase()}>
				{(shown) => <RecapBars {...props} shown={shown} />}
			</MoreRows>
		</ChartFrame>
	);
}

/** One that came as a link alone is named by the history, or asked for. */
function RecapBars({ title, kind, entries, data, range, shown }: RecapListProps & { shown: number }) {
	const open = useOpen();
	const navigate = useNavigate();
	const known = entries.slice(0, shown).map((e) => withName(e, data.names));
	const nameless = known.flatMap((e) => (e.name === null && e.uri ? e.uri : []));
	const { ref, near } = useNearScreen(nameless.length > 0);
	const found = useLinkNames(nameless, near);
	const time = listeningFormat(Math.max(0, ...entries.map((e) => e.ms ?? 0)));
	// A bar only says something beside the others'.
	const measure = (["streams", "ms"] as const).find((by) => entries.every((e) => e[by] !== null));
	return (
		<div ref={ref}>
			<BarList
				label={title}
				// Of all of them, so the scale stays the same as more show.
				max={measure && Math.max(1, ...entries.map((e) => e[measure] ?? 0))}
				items={known.map((e, i) => {
					const { uri } = e;
					const asked = e.name === null && uri ? found.get(uri) : undefined;
					const name = e.name ?? asked?.name;
					const here =
						name && !uri && kind !== "genre"
							? data.find(name, [kind === "song" ? "track" : kind], range ?? {}, e.artist)
							: null;
					const artist = e.artist ?? asked?.artist ?? here?.artist ?? null;
					const press = () => {
						if (!name) return;
						if (here) openEntity({ ref: here.ref, range, rangeLabel: range?.label });
						else if (kind === "song") open.song({ name, artist, uri });
						else if (kind === "artist") open.artist({ name, uri });
						else void navigate(uri ? `/album/${uri.split(":")[2]}` : searchFor(name, artist));
					};
					return {
						key: `${uri ?? name ?? ""}${i}`,
						label: name ?? (asked === null ? `Couldn't look up this ${kind}` : "Looking up its name…"),
						sublabel: kind === "song" || kind === "album" ? (artist ?? undefined) : undefined,
						value: measure ? (e[measure] ?? 0) : undefined,
						display: e.streams !== null ? pluralize(e.streams, "stream") : e.ms !== null ? time(e.ms) : "",
						leading:
							kind === "genre" ? undefined : here ? (
								<EntityArt row={here} />
							) : (
								<LinkArt uri={uri} album={kind === "album"} artist={kind === "artist" ? (name ?? "") : undefined} />
							),
						onSelect: !name || kind === "genre" ? undefined : press,
					};
				})}
			/>
		</div>
	);
}
