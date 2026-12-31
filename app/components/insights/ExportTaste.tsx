/** How Spotify sees its user: by the artists they play, and for the ads they get. */
import { Car, ExternalLink, Megaphone, Music2, Smartphone, Sparkles, Ticket } from "lucide-react";
import type { ReactNode } from "react";
import type { AdGroupId } from "../../accountData/adInterests";
import type { GroupId } from "../../accountData/insights";
import { SPOTIFY_DATA_REQUEST_URL } from "../../lib/env";
import { formatNumber, pluralize } from "../../lib/format";
import { openExternal } from "../../lib/platform";
import { ChartFrame } from "../charts/ChartFrame";
import { EntityArt } from "../history/EntityArt";
import { MoreRows } from "../history/MoreRows";
import { Artwork } from "../media/Artwork";
import { Button } from "../ui/Button";
import { Section } from "../ui/Layout";
import type { ExportInsightsData } from "./exportInsightsData";
import { useOpen } from "./exportShared";
import { Texts } from "./ExportTexts";

/** Spotify's groups of an artist's listeners. */
const GROUP: Record<GroupId, { title: string; about: string }> = {
	super: { title: "Super listener", about: "You play them often, and by choice" },
	moderate: { title: "Moderate listener", about: "You play them now and then" },
	light: { title: "Light listener", about: "You've only played them a little lately" },
	previous: { title: "Used to listen", about: "You played them before, but not in the last month" },
};

/** Their photos would take up to two look-ups each: only the closest groups have them. */
const PICTURED: ReadonlySet<GroupId | null> = new Set(["super", "moderate"]);
const ANY_TIME = {};

export function TasteSection({ data }: { data: ExportInsightsData }) {
	const { parts, audiences } = data;
	const notes = parts.taste?.notes ?? [];
	if (!notes.length && !audiences.length) return null;
	return (
		<Section
			id="taste"
			title="How Spotify sees you"
			description={
				audiences.length
					? "Spotify sorts every artist's listeners by how much they play them. These are the groups you were in when it made your export."
					: undefined
			}
		>
			<div className="grid grid-cols-1 gap-6 @2xl:grid-cols-2">
				{notes.length ? (
					<ChartFrame title="Spotify's notes on your taste" className="@2xl:col-span-2">
						<Texts items={notes.map((n) => ({ ...n, meta: null }))} />
					</ChartFrame>
				) : null}
				{audiences.map((g, i) => {
					const words = g.id ? GROUP[g.id] : { title: g.name, about: null };
					return (
						<ChartFrame
							key={words.title}
							title={words.title}
							description={[pluralize(g.artists.length, "artist"), words.about].filter(Boolean).join(". ")}
							className={audiences.length % 2 && i === audiences.length - 1 ? "@2xl:col-span-2" : undefined}
						>
							<MoreRows count={g.artists.length} first={12} step={48} what={`artists: ${words.title.toLowerCase()}`}>
								{(shown) => (
									<ul aria-label={words.title} className="flex flex-wrap gap-2">
										{g.artists.slice(0, shown).map((name, n) => (
											<li key={name} className="max-w-full">
												<ArtistChip name={name} pictured={PICTURED.has(g.id) && n < 12} data={data} />
											</li>
										))}
									</ul>
								)}
							</MoreRows>
						</ChartFrame>
					);
				})}
			</div>
		</Section>
	);
}

function ArtistChip({ name, pictured, data }: { name: string; pictured: boolean; data: ExportInsightsData }) {
	const open = useOpen();
	const known = pictured ? data.find(name, ["artist"], ANY_TIME) : null;
	return (
		<button
			type="button"
			onClick={() => open.artist({ name, uri: null })}
			className="flex h-9 max-w-full items-center gap-2 rounded-full border border-line-strong px-3 text-sm font-semibold transition-colors hover:border-fg hover:bg-surface-2 has-[[data-photo]]:pl-1"
		>
			{pictured ? (
				<span data-photo className="flex shrink-0">
					{known ? (
						<EntityArt row={known} size={28} className="size-7" />
					) : (
						<Artwork images={undefined} size={28} round className="size-7" />
					)}
				</span>
			) : null}
			<span className="min-w-0 truncate">{name}</span>
		</button>
	);
}

const AD_GROUP: Record<AdGroupId, { title: string; about: string; icon: ReactNode }> = {
	interests: { title: "Interests", about: "Topics it thinks you care about", icon: <Sparkles /> },
	music: { title: "Music", about: "Genres advertisers can reach you by", icon: <Music2 /> },
	buying: { title: "Might buy", about: "Things it thinks you're shopping for", icon: <Car /> },
	events: { title: "Events", about: "Festivals and shows it thinks you'd go to", icon: <Ticket /> },
	advertisers: { title: "Advertisers", about: "Companies with you on a list of their own", icon: <Megaphone /> },
	habits: { title: "Devices and habits", about: "What you use, and how you listen", icon: <Smartphone /> },
};

export function InterestsSection({ data: { interests } }: { data: ExportInsightsData }) {
	const { groups, codes } = interests;
	if (!groups.length && !codes) return null;
	const total = groups.reduce((n, g) => n + g.names.length, 0);
	return (
		<Section
			id="ad-interests"
			title="Ad interests"
			description="What Spotify thinks interests you, used to choose the ads you get"
			action={
				<Button
					variant="outline"
					size="sm"
					wrap
					icon={<ExternalLink aria-hidden className="size-4" />}
					onClick={() => void openExternal(SPOTIFY_DATA_REQUEST_URL)}
				>
					Spotify privacy settings
				</Button>
			}
		>
			<div className="card p-5 sm:p-6">
				<div className="grid grid-cols-1 gap-x-8 gap-y-7 @2xl:grid-cols-2 @5xl:grid-cols-3">
					{groups.map(({ id, names }) => {
						const { title, about, icon } = AD_GROUP[id];
						return (
							<div key={id} className="min-w-0">
								<h3 className="flex items-center gap-2 font-bold text-fg">
									<span aria-hidden className="text-accent-text [&_svg]:size-4">
										{icon}
									</span>
									{title}
								</h3>
								<p className="mt-0.5 mb-3 text-sm text-muted">{about}</p>
								<MoreRows count={names.length} first={10} step={100} what={title.toLowerCase()}>
									{(shown) => (
										<ul aria-label={title} className="flex flex-wrap gap-2">
											{names.slice(0, shown).map((name) => (
												<li
													key={name}
													className="max-w-full rounded-full bg-surface-2 px-3 py-1.5 text-sm break-words text-fg"
												>
													{name}
												</li>
											))}
										</ul>
									)}
								</MoreRows>
							</div>
						);
					})}
				</div>
				{codes ? (
					<p className="mt-6 text-sm text-muted first:mt-0">
						{total ? "Your export has another " : "Your export has "}
						{formatNumber(codes)} {codes === 1 ? "entry that is a code" : "entries that are codes"} only Spotify can
						read.
					</p>
				) : null}
			</div>
		</Section>
	);
}
