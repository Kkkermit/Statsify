/** Where a check's artists come from: playlists, followed artists and top artists, gathered once per check. */
import type { PacedOptions } from "../spotify/releaseEndpoints";
import type { Artist, Playlist, PlaylistItem, TimeRange } from "../spotify/types";
import { artistsOf, rankArtists, type ArtistCount, type RankedArtist } from "./artists";
import type { PlaylistRecord } from "./db";
import type { ScanContext } from "./scan";

/** Playlists read for their artists (besides those kept on this device), and how many of their songs. */
const MAX_PLAYLISTS = 40;
const PLAYLIST_SONGS = 200;
/** An unchanged playlist is read again after a week all the same. */
const PLAYLIST_REREAD_MS = 7 * 86_400_000;
/** Pages of 50 read at most of the user's playlists, and of the artists they follow. */
const MAX_PAGES = 4;
const TOP_RANGES: TimeRange[] = ["medium_term", "long_term"];

export class Sources {
	private kept: { id: string; artists: ArtistCount[] }[] = [];
	private read = new Map<string, PlaylistRecord>();
	private followed: Pick<Artist, "id" | "name">[] = [];
	private top: Pick<Artist, "id" | "name">[] = [];
	private mine: Playlist[] | null = null;
	private errors: unknown[] = [];

	constructor(
		private ctx: ScanContext,
		private startedAt: number,
		private request: <T>(run: (options: PacedOptions) => Promise<T>) => Promise<T>,
		private fatal: (err: unknown) => boolean,
	) {
		for (const p of ctx.kept.playlists) this.read.set(p.id, p);
	}

	private async attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
		try {
			return await run();
		} catch (err) {
			if (this.fatal(err)) throw err;
			this.errors.push(err);
			return undefined;
		}
	}

	async gatherLists(): Promise<void> {
		const { api } = this.ctx;
		const cached = api.cached();
		this.kept = await api.keptPlaylists().catch(() => []);
		const { lists } = this.ctx.kept;
		if (lists?.check === this.startedAt) {
			this.followed = lists.followed;
			this.top = lists.top;
			this.mine = lists.mine;
			return;
		}
		this.followed =
			cached.followed ??
			(await this.attempt(async () => {
				const out: Artist[] = [];
				let after: string | undefined;
				for (let page = 0; page < MAX_PAGES; page++) {
					const next = await this.request((o) => api.followedPage(after, o));
					out.push(...next.items);
					if (!next.after) break;
					after = next.after;
				}
				return out;
			})) ??
			[];
		for (const range of TOP_RANGES) {
			const top = cached.top[range] ?? (await this.attempt(() => this.request((o) => api.topArtists(range, o))));
			if (top) this.top.push(...top);
		}
		this.mine =
			cached.playlists ??
			(await this.attempt(async () => {
				const out: Playlist[] = [];
				for (let page = 0; page < MAX_PAGES; page++) {
					const next = await this.request((o) => api.playlistsPage(page * 50, o));
					out.push(...next.items);
					if (!next.more) break;
				}
				return out;
			})) ??
			null;
		if (
			!this.kept.length &&
			!this.read.size &&
			!this.followed.length &&
			!this.top.length &&
			this.mine === null &&
			this.errors.length
		)
			throw this.errors[0];
		if (!this.errors.length)
			this.ctx.kept.lists = { check: this.startedAt, followed: this.followed, top: this.top, mine: this.mine };
	}

	/** The user's own and collaborative playlists that aren't kept on this device. */
	private toRead(): Playlist[] {
		if (!this.mine) return [];
		const kept = new Set(this.kept.map((p) => p.id));
		const me = this.ctx.me;
		return this.mine
			.filter((p) => (me === null || p.owner.id === me || p.collaborative) && !kept.has(p.id))
			.slice(0, MAX_PLAYLISTS);
	}

	/**
	 * Read the playlists that are new, changed or due again, and forget those that left the user's
	 * library. Whether the artists may have changed.
	 */
	async readPlaylists(): Promise<boolean> {
		const { api, db, env } = this.ctx;
		const wanted = this.toRead();
		// The list couldn't be read: keep what was read before.
		if (!this.mine) return false;
		const ids = new Set(wanted.map((p) => p.id));
		const drop = [...this.read.keys()].filter((id) => !ids.has(id));
		for (const id of drop) this.read.delete(id);
		if (drop.length) await db.putPlaylists([], drop);
		let changed = drop.length > 0;
		for (const p of wanted) {
			const before = this.read.get(p.id);
			if (before && p.snapshotId && before.snapshot === p.snapshotId && env.now() - before.readAt < PLAYLIST_REREAD_MS)
				continue;
			const items = await this.attempt(async () => {
				const out: PlaylistItem[] = [];
				for (let offset = 0; offset < PLAYLIST_SONGS; offset += 50) {
					const page = await this.request((o) => api.playlistItemsPage(p.id, offset, o));
					out.push(...page.items);
					if (!page.more) break;
				}
				return out;
			});
			if (!items) continue;
			const record: PlaylistRecord = { id: p.id, snapshot: p.snapshotId, readAt: env.now(), artists: artistsOf(items) };
			this.read.set(p.id, record);
			changed = true;
			// Kept one by one, so a check cut short here doesn't read them all again.
			this.ctx.kept.playlists = [...this.read.values()];
			await db.putPlaylists([record], []);
		}
		this.ctx.kept.playlists = [...this.read.values()];
		return changed;
	}

	rank(): RankedArtist[] {
		const ranked = rankArtists({
			playlists: [...this.kept.map((p) => p.artists), ...[...this.read.values()].map((p) => p.artists)],
			followed: this.followed,
			top: this.top,
		});
		this.ctx.report({ type: "ranked", artists: ranked });
		return ranked;
	}
}
