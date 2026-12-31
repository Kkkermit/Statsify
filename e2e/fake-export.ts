/**
 * Fictional Spotify data exports, shaped like the real ones. Unit tests use them too, so nothing from
 * Playwright belongs here.
 */
import { strToU8, zipSync } from "fflate";

/** In every private file, and beside the one field read from Userdata.json. It must never turn up. */
export const SECRET = "never-to-be-seen";

type Files = Record<string, unknown>;

const id = (kind: string, n: number) => `spotify:${kind}:${kind.slice(0, 2)}${String(n).padStart(20, "0")}`;
export const exportSong = (n: number) => ({
	name: `Paper Lantern ${n}`,
	artist: `The Example Band ${n % 7}`,
	album: `Quiet Streets ${n % 11}`,
	uri: id("track", n),
});
const saved = (n: number) => {
	const { name, ...rest } = exportSong(n);
	return { ...rest, track: name };
};
const inPlaylist = (n: number) => {
	const s = exportSong(n);
	return {
		track: { trackName: s.name, artistName: s.artist, albumName: s.album, trackUri: s.uri },
		episode: null,
		audiobook: null,
		localTrack: null,
		addedDate: "2024-01-20",
	};
};
const range = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

/** Files whose names say they are private, which Statsify never opens. */
export const PRIVATE_FILES: Files = {
	"Payments.json": { payment_method: SECRET },
	"Purchases.json": [{ item: SECRET }],
	"FamilyPlan.json": { address: SECRET },
	"DuoNewFamily.json": { address: SECRET },
	"UserAddress.json": { street: SECRET },
	"Identity.json": { displayName: SECRET },
	"Identifiers.json": { identifierType: "email", identifierValue: SECRET },
	"MessageData.json": [{ chat: "Playlist", messages: [{ text: SECRET }] }],
	"CustomerServiceHistory.json": [{ message: SECRET }],
	"PreciseLocation.json": [{ lat: 1, note: SECRET }],
	"SpotifyForArtists.json": { artist: SECRET },
};

/** "Account data": the past year's plays, and a file for each part. */
export function accountDataFiles(): Files {
	return {
		"StreamingHistory_music_0.json": [
			{
				endTime: "2024-03-01 10:00",
				artistName: "The Example Band 1",
				trackName: "Paper Lantern 1",
				msPlayed: 200_000,
			},
			{
				endTime: "2024-03-01 10:04",
				artistName: "The Example Band 2",
				trackName: "Paper Lantern 2",
				msPlayed: 180_000,
			},
		],
		"StreamingHistory_podcast_0.json": [
			{ endTime: "2024-03-02 08:30", podcastName: "Harbour Stories", episodeName: "The ferry", msPlayed: 1_500_000 },
		],
		"StreamingHistory_audiobook_0.json": [
			{ endTime: "2024-03-02 22:10", audiobookName: "A Made-up Voyage", chapterName: "Chapter 1", msPlayed: 900_000 },
		],
		"YourLibrary.json": {
			tracks: range(40, saved),
			albums: range(6, (n) => ({
				artist: `The Example Band ${n % 7}`,
				album: `Quiet Streets ${n}`,
				uri: id("album", n),
			})),
			shows: [{ name: "Harbour Stories", publisher: "Example Audio", uri: id("show", 1) }],
			episodes: [{ name: "The ferry", show: "Harbour Stories", uri: id("episode", 1) }],
			bannedTracks: [saved(90)],
			artists: range(5, (n) => ({ name: `The Example Band ${n}`, uri: id("artist", n) })),
			bannedArtists: [{ name: "Loud Neighbours", uri: id("artist", 90) }],
			other: [],
		},
		"Playlist1.json": {
			playlists: [
				{
					name: "Morning coffee",
					lastModifiedDate: "2024-03-01",
					collaborators: [],
					items: [
						...range(12, inPlaylist),
						{
							track: null,
							episode: { episodeName: "The ferry", showName: "Harbour Stories", episodeUri: id("episode", 1) },
							audiobook: null,
							localTrack: null,
							addedDate: "2024-01-21",
						},
						{
							track: null,
							episode: null,
							audiobook: null,
							localTrack: { uri: "spotify:local:a:b:c:200" },
							addedDate: "2024-01-22",
						},
					],
					description: null,
					numberOfFollowers: 3,
				},
				{
					name: "Long drives",
					lastModifiedDate: "2023-08-15",
					collaborators: [],
					items: range(30, inPlaylist),
					description: "",
					numberOfFollowers: 0,
				},
			],
		},
		"Playlist2.json": {
			playlists: [
				{
					name: "Empty for now",
					lastModifiedDate: "2024-02-02",
					collaborators: [],
					items: [],
					description: null,
					numberOfFollowers: 0,
				},
			],
		},
		"SearchQueries.json": [
			...["p", "pape", "paper lan"].map((searchQuery, i) => ({
				platform: "IPHONE",
				searchTime: `2024-02-12T10:17:5${i}.274Z[UTC]`,
				searchQuery,
				searchInteractionURIs: i === 2 ? [exportSong(1).uri] : [],
			})),
			{
				platform: "WINDOWS_DESKTOP",
				searchTime: "2024-01-03T21:00:00Z[UTC]",
				searchQuery: "harbour stories",
				searchInteractionURIs: [],
			},
		],
		"Follow.json": { followerCount: 12, followingUsersCount: 8, dismissingUsersCount: 1 },
		"Userdata.json": {
			username: SECRET,
			email: `${SECRET}@example.com`,
			country: "GB",
			createdFromFacebook: false,
			facebookUid: null,
			birthdate: "1990-01-01",
			gender: SECRET,
			postalCode: SECRET,
			mobileNumber: SECRET,
			creationTime: "2014-03-12",
		},
		"Inferences.json": {
			inferences: [
				"1P_Custom_Coffee_Drinkers_UK",
				"3P_Commuters_US_21Aug2023",
				"Concert goers",
				"Concert goers",
				"8f14e45fceea167a5a36dedd4bea2543",
			],
		},
		"Marquee.json": range(5, (n) => ({
			artistName: `The Example Band ${n}`,
			segment: ["Super Listeners", "Previously Active Listeners"][n % 2],
		})),
		"YourSoundCapsule.json": {
			stats: ["2024-08-01", "2024-07-01"].map((date, i) => ({
				date,
				streamCount: 420 - i * 60,
				secondsPlayed: 86_000 - i * 9_000,
				topTracks: range(3, (n) => ({ name: exportSong(n).name, streamCount: 30 - n, secondsPlayed: 6_000 - n * 100 })),
				topArtists: range(3, (n) => ({
					name: `The Example Band ${n}`,
					streamCount: 60 - n,
					secondsPlayed: 12_000 - n * 100,
				})),
				topGenres: [{ name: "indie folk", streamCount: 90, secondsPlayed: 18_000 }],
			})),
			highlights: [],
		},
		"Wrapped2024.json": {
			topArtists: { numUniqueArtists: 63, topArtists: range(3, (n) => id("artist", n)) },
			topTracks: {
				distinctTracksPlayed: 412,
				topTracks: range(3, (n) => ({ trackUri: exportSong(n).uri, count: 90 - n, msPlayed: 18_000_000 - n })),
			},
			topGenres: { totalNumGenres: 18, topGenres: ["indie folk", "ambient"] },
			yearlyMetrics: {
				totalMsListened: 1_482_000_000,
				mostListenedDay: "2024-06-21",
				mostListenedDayMinutes: 402.5,
				percentGreaterThanWorldwideUsers: 91,
			},
		},
		"TasteProfile.json": {
			tasteProfile: {
				summary: "Warm guitars on weekday mornings, synths after dark.",
				updatedAt: "2024-11-02T08:00:00Z",
				uris: [id("artist", 1)],
				notes: [{ note: "Less drum and bass, please", createdAt: "2024-11-03T09:00:00Z" }],
			},
		},
		"Prompts.json": [
			{
				prompt: "Slow songs for a long train ride",
				timestamp: "2024-10-05T17:20:00Z",
				feature: "AI_PLAYLIST",
				results: [exportSong(1).uri],
			},
		],
		"VoiceInput.json": {
			utterances: [
				{ transcribedUtterance: "play something calm", language: "en-GB", timestamp: "2024-09-01T07:10:00Z" },
			],
		},
		"PodcastInteractivityRatedShow.json": {
			ratedShows: [{ showName: "Harbour Stories", rating: 5, ratedAt: "2024-05-02" }],
		},
		"PodcastInteractivityComments.json": [
			{
				showName: "Harbour Stories",
				episodeName: "The ferry",
				comment: "More about the lighthouse!",
				createdAt: "2024-05-03T12:00:00Z",
			},
		],
		...PRIVATE_FILES,
	};
}

/** An id that is only a code, as Spotify writes a genre since 2025. */
const code = (n: number) => `spotify:concept:${String(n).padStart(22, "0")}`;
const highlight = (date: string, highlightType: string, key: string, about: object) => ({
	date,
	highlightType,
	[`${key}Highlight`]: about,
});

/**
 * "Account data" as it has come since late 2026: Sound Capsule by the week, with highlights, a Wrapped with links and
 * codes, a playlist that goes on in the next file, and files with nothing in them.
 */
export function newerAccountDataFiles(): Files {
	const files = accountDataFiles();
	const user = files["Userdata.json"];
	for (const gone of ["Userdata", "Wrapped2024", "TasteProfile", "Prompts", "VoiceInput"]) delete files[`${gone}.json`];
	const drives = { name: "Long drives", lastModifiedDate: "2026-08-15", collaborators: [], description: "" };
	const week = (date: string, i: number) => ({
		date,
		streamCount: 0,
		secondsPlayed: 90_000 - i * 9_000,
		topTracks: range(8, (n) => ({ name: exportSong(n + i).name, streamCount: 20 - n, secondsPlayed: 4_000 - n * 100 })),
		topArtists: range(8, (n) => ({
			name: `The Example Band ${(n + i) % 7}`,
			streamCount: 40 - n,
			secondsPlayed: 9_000 - n * 100,
		})),
		topGenres: [],
	});
	return {
		...files,
		"UserAttributes.json": user,
		"Playlist1.json": {
			playlists: [
				{ name: "Quiet corner", lastModifiedDate: "2026-02-02", items: range(3, inPlaylist), numberOfFollowers: 0 },
				{ ...drives, items: range(20, inPlaylist), numberOfFollowers: 2 },
			],
		},
		"Playlist2.json": {
			playlists: [{ ...drives, items: range(15, (n) => inPlaylist(n + 20)), numberOfFollowers: 2 }],
		},
		"Inferences.json": {
			inferences: [
				"Interest | Food & Drink | Cooking | Cooking(1P)",
				"Interest | Music | Dream Pop | Dream Pop(1P)",
				"Purchase Intent* | Home | Home and Garden | Home and Garden(1P)",
				"1P_Event_Affinity_Harbour Lights Festival",
				"Custom Audience Example Coffee Company Business",
				"1P_Custom_Commuters_UK",
				"8f14e45fceea167a5a36dedd4bea2543",
				"a1b2c3d4-e5f6-7890-abcd-ef1234567890",
			],
		},
		"YourSoundCapsule.json": {
			stats: ["2026-12-14", "2026-12-07", "2026-11-30"].map(week),
			highlights: [
				highlight("2026-12-13", "TIME_WELL_SPENT", "timeWellSpent", {
					dimension: "album",
					items: [
						{ entity: "Quiet Streets 1", secondsPlayed: 7_860 },
						{ entity: "Quiet Streets 2", secondsPlayed: 2_700 },
					],
				}),
				highlight("2026-12-13", "ON_REPEAT", "onRepeat", { entity: "Paper Lantern 3", streamCount: 19 }),
				highlight("2026-12-06", "MILESTONE", "multiEntityMilestone", {
					entities: range(4, (n) => `The Example Band ${n}`),
					milestoneListeningSeconds: 108_000,
				}),
				highlight("2026-12-06", "PROPORTION_LISTENING_ENTITY", "proportionListening", {
					entity: "Long drives",
					listeningPercentage: 41.6,
				}),
				highlight("2026-11-29", "FIRST_TO_DISCOVER", "firstToDiscover", {
					entity: "Paper Lantern 9",
					country: "GB",
					position: 3204,
				}),
				highlight("2026-11-29", "STREAKS", "streaks", { entity: "The Example Band 2", dayStreaks: 7 }),
				highlight("2026-11-22", "UNLIKE_COMBINATION", "unlikeCombination", {
					firstEntity: "The Example Band 1",
					secondEntity: "The Example Band 6",
				}),
				highlight("2026-11-22", "YOU_STAND_OUT", "youStandOut", {
					entity: "The Example Band 1",
					country: "GB",
					secondsPlayed: 5_760,
					marketAvgSecondsPlayed: 431.5,
				}),
				highlight("2026-11-01", "MONTHLY_RECAP", "monthlyRecap", {
					totalSecondsPlayed: 390_000,
					topTracks: range(10, (n) => exportSong(n).name),
					topArtists: range(7, (n) => `The Example Band ${n}`),
				}),
			],
		},
		"Wrapped2026.json": {
			topArtists: {
				topArtistUris: range(5, (n) => id("artist", n)),
				numUniqueArtists: 912,
				topNPercentileFan: 0.004,
				topArtistMsPlayed: 86_400_000,
			},
			topPodcasts: { topPodcastsUri: [], totalPodcastMilliseconds: 0 },
			topTracks: {
				topTracks: range(5, (n) => ({ trackUri: exportSong(n).uri, count: 90 - n, msPlayed: 18_000_000 - n })),
				numUniqueTracks: 2_310,
			},
			yearlyMetrics: { totalMsListened: 3_600_000_000 },
			topAlbums: { topAlbums: range(5, (n) => id("album", n)), numCompletedAlbums: 34, topAlbumTimePlayed: 9_000_000 },
			topGenres: { topGenres: range(5, code), totalNumGenres: 118 },
			clubs: {
				userClub: "NIGHT_BUS_COLLECTIVE",
				percentInClub: 4.2,
				role: "SCOUT",
				artists: range(6, (n) => id("artist", n)),
			},
			listeningAge: { listeningAge: 34, windowStartYear: 2008, decadePhase: "late" },
			party: {
				topArtistUris: range(7, (n) => id("artist", n)),
				numListenedAlbums: 34,
				weightedMsAvgTempo: 112.4,
				percentListenedExplicit: 4.1,
				percentListenedNight: 38.2,
				percentHappyTracks: 29.4,
				percentChillTracks: 46.3,
				percentPartyTracks: 17.8,
				totalNumListeningDays: 341,
				streakNumListeningDays: 96,
				numArtistsDiscovered: 270,
			},
			topArtistRace: {
				topArtists: range(3, (n) => ({
					artistUri: id("artist", n),
					monthsStats: ["JANUARY", "FEBRUARY", "MARCH"].map((month, m) => ({
						rank: ((n + m) % 3) + 1,
						month,
						trailSize: "SMALL",
					})),
				})),
			},
			archiveReports: {
				archiveReports: [
					{
						columnQualifier: "20260621",
						minutesListened: 402,
						reason: "BIGGEST_DAY",
						title: "The longest day, soundtracked",
						description: "From a quiet breakfast to a loud bus ride.",
						filedUnderTags: "",
					},
				],
			},
		},
		// The only one, and with a time that is no time.
		"UserPrompts.json": { created_timestamp: "1970-01-01T00:00:00Z", message: "Slow songs for a long train ride" },
		"AgentGateway.json": { conversations: [] },
		"S4XProfile.json": { account: { email: SECRET, fullName: SECRET }, teams: [] },
		"AdsIdentitySecondPartyIdentifiers.json": { id: SECRET },
		"iDJAudio.json": { filesMetadata: [] },
	};
}

/** "Extended streaming history": `plays` plays, one every five minutes. */
function extendedHistoryFiles(plays = 60): Files {
	return {
		"Streaming_History_Audio_2023-2024_0.json": range(plays, (n) => {
			const s = exportSong(n % 40);
			return {
				ts: new Date(Date.UTC(2024, 0, 1, 8, n * 5)).toISOString().replace(".000Z", "Z"),
				platform: "windows",
				ms_played: 200_000,
				conn_country: "GB",
				ip_addr: "192.0.2.1",
				master_metadata_track_name: s.name,
				master_metadata_album_artist_name: s.artist,
				master_metadata_album_album_name: s.album,
				spotify_track_uri: s.uri,
				episode_name: null,
				episode_show_name: null,
				spotify_episode_uri: null,
				reason_start: "trackdone",
				reason_end: "trackdone",
				shuffle: false,
				skipped: false,
				offline: false,
				offline_timestamp: null,
				incognito_mode: false,
			};
		}),
	};
}

/** A zip as Spotify makes it. Strings and bytes go in as they are, anything else as JSON. */
export function zipExport(files: Files, folder = "Spotify Account Data"): Uint8Array<ArrayBuffer> {
	const entries: Record<string, Uint8Array> = { [`${folder}/ReadMeFirst.pdf`]: strToU8("%PDF-1.4") };
	for (const [name, contents] of Object.entries(files))
		entries[`${folder}/${name}`] =
			contents instanceof Uint8Array
				? contents
				: strToU8(typeof contents === "string" ? contents : JSON.stringify(contents));
	return new Uint8Array(zipSync(entries, { level: 1 }));
}

export const accountDataZip = () => zipExport(accountDataFiles());
export const newerAccountDataZip = () => zipExport(newerAccountDataFiles());
export const extendedHistoryZip = (plays?: number) =>
	zipExport(extendedHistoryFiles(plays), "Spotify Extended Streaming History");
/** Both exports in one zip. */
export const fullExportZip = () => zipExport({ ...extendedHistoryFiles(), ...accountDataFiles() }, "MyData");
