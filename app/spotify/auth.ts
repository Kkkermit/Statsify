/**
 * Spotify sign-in (Authorization Code + PKCE) and token lifecycle.
 *
 * - Browser build: redirect to Spotify, come back to /callback.
 * - Desktop build: open the consent page in the user's normal browser and receive the
 *   redirect on a 127.0.0.1 loopback listener owned by the Rust shell.
 * Tokens live only on this machine (localStorage of the app's WebView profile).
 */
import { create } from "zustand";
import { DESKTOP_REDIRECT_URI, DESKTOP_SIGN_IN_PORT, envClientId, IS_DESKTOP, isValidClientId, webRedirectUri } from "../lib/env";
import { keptRead, whenKeptRead } from "../lib/keptState";
import { desktopOAuthListen, openExternal } from "../lib/platform";
import { readJSON, removeKey, writeJSON } from "../lib/storage";
import { useSettings } from "../settings/store";
import { codeChallenge, randomString } from "./pkce";

/** What the browser's own player (Web Playback SDK) needs on top of the other scopes. */
export const WEB_PLAYER_SCOPES = ["streaming", "user-read-email"];

/**
 * Least privilege: only what a feature uses. The email scope only where the browser's player
 * demands it, and no saved podcast positions (Spotify resumes those itself).
 */
const SCOPES = [
	"user-read-private",
	"user-top-read",
	"user-read-recently-played",
	"user-library-read",
	"playlist-read-private",
	"playlist-read-collaborative",
	// Saving instant playlists (always private: Statsify never publishes one), and adding a song to
	// a private or collaborative playlist of yours.
	"playlist-modify-private",
	// Adding a song to one of your own public playlists. Statsify never makes a playlist public.
	"playlist-modify-public",
	// Liking and unliking songs (Liked Songs).
	"user-library-modify",
	"user-follow-read",
	"user-read-playback-state",
	"user-modify-playback-state",
	"user-read-currently-playing",
	// Playing in the browser: Spotify's Web Playback SDK refuses a token without both (its guide
	// lists streaming, user-read-email and user-read-private). Statsify never reads the address.
	// The desktop app can't play in its WebView (no DRM), so it asks for neither.
	...(IS_DESKTOP ? [] : WEB_PLAYER_SCOPES),
];

const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const TOKENS_KEY = "ss.auth";
const PENDING_KEY = "ss.auth.pending";
const DEMO_KEY = "ss.demo";
/** A sign-in not finished within this time has to start again. */
const PENDING_TTL = 10 * 60_000;
const ALPHANUMERIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

interface Tokens {
	accessToken: string;
	refreshToken: string;
	expiresAt: number;
	scope: string;
	/**
	 * Which sign-in these tokens come from, kept through refreshes, so a change made in another tab
	 * can be told apart: the same sign-in refreshed, or a different one. Older sign-ins have none.
	 */
	login?: string;
	/**
	 * The Client ID that issued these tokens: refreshing them under any other is refused. Saving a
	 * new ID (to sign in with it) leaves the current sign-in working until that sign-in completes.
	 * Older sign-ins have none and refresh with the saved ID.
	 */
	clientId?: string;
	/**
	 * The Spotify account these tokens belong to, once Spotify has said (`/me`), so its history and
	 * folders, kept on this device, open before Spotify answers: on a PC that has only just started,
	 * the network may not be up yet.
	 */
	account?: string;
}

interface PendingLogin {
	verifier: string;
	state: string;
	redirectUri: string;
	createdAt: number;
}

type AuthStatus = "signed-out" | "signing-in" | "signed-in" | "demo";

interface AuthStore {
	status: AuthStatus;
	tokens: Tokens | null;
	error: string | null;
	/**
	 * `error` comes from a sign-in that failed (not from a session that ended), so a wrong Client ID
	 * or Redirect URI may be the cause and the UI offers to check them.
	 */
	signInFailed: boolean;
	/** Desktop: the consent URL, shown for copying if the browser couldn't be opened. */
	manualUrl: string | null;
	/**
	 * The session's number (see `currentSession`), so per-account state can be wiped on every change
	 * of session, including one that keeps the status (another tab signed in as someone else).
	 */
	session: number;
	setError: (error: string | null) => void;
}

function validTokens(value: unknown): value is Tokens {
	const t = value as Partial<Tokens> | null;
	return Boolean(t && typeof t.accessToken === "string" && t.accessToken && typeof t.refreshToken === "string" && t.refreshToken && Number.isFinite(t.expiresAt));
}

function validPending(value: unknown): value is PendingLogin {
	const p = value as Partial<PendingLogin> | null;
	return Boolean(p && typeof p.state === "string" && typeof p.verifier === "string" && typeof p.redirectUri === "string" && Number.isFinite(p.createdAt));
}

/** The stored tokens, or null: only the fields Statsify wrote, of the types it wrote (hasScope splits `scope`). */
function storedTokens(): Tokens | null {
	const tokens = readJSON<unknown>(TOKENS_KEY, null);
	if (!validTokens(tokens)) return null;
	return {
		accessToken: tokens.accessToken,
		refreshToken: tokens.refreshToken,
		expiresAt: tokens.expiresAt,
		scope: typeof tokens.scope === "string" ? tokens.scope : "",
		...(typeof tokens.login === "string" && tokens.login ? { login: tokens.login } : {}),
		...(typeof tokens.clientId === "string" && isValidClientId(tokens.clientId) ? { clientId: tokens.clientId.trim() } : {}),
		...(validAccount(tokens.account) ? { account: tokens.account } : {}),
	};
}

const validAccount = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 128;

/** The session in storage, which every tab of the app shares. */
function storedSession(): Pick<AuthStore, "status" | "tokens"> {
	if (readJSON<unknown>(DEMO_KEY, false) === true) return { status: "demo", tokens: null };
	const tokens = storedTokens();
	return tokens ? { status: "signed-in", tokens } : { status: "signed-out", tokens: null };
}

const sameLogin = (a: Tokens, b: Tokens) => (a.login ?? "") === (b.login ?? "");

/**
 * Whether storage holds a sign-in: the session the app is on, or (desktop) the one a saved copy
 * that answered late has just put back, which the app takes a moment later.
 */
export function hasStoredSignIn(): boolean {
	return storedSession().status === "signed-in";
}

export const useAuth = create<AuthStore>()((set) => ({
	...storedSession(),
	error: null,
	signInFailed: false,
	manualUrl: null,
	session: 0,
	setError: (error) => set({ error, signInFailed: false }),
}));

/**
 * Bumped on every session change (sign in, sign out, demo). Async work that started in an
 * older session (token refreshes in particular) is discarded instead of applied.
 */
let sessionEpoch = 0;
let refreshing: { epoch: number; promise: Promise<string> } | null = null;

function newSession() {
	sessionEpoch++;
	refreshing = null;
}

export function clientId(): string | null {
	const fromSettings = useSettings.getState().clientId.trim();
	return fromSettings || envClientId() || null;
}

export function isDemo(): boolean {
	return useAuth.getState().status === "demo";
}

function saveTokens(tokens: Tokens) {
	writeJSON(TOKENS_KEY, tokens);
	useAuth.setState({ tokens, status: "signed-in", error: null, signInFailed: false, session: sessionEpoch });
}

export class AuthError extends Error {
	constructor(
		message: string,
		public readonly code: "no_client_id" | "denied" | "state_mismatch" | "exchange_failed" | "expired" | "cancelled" | "network" | "unavailable",
	) {
		super(message);
		this.name = "AuthError";
	}
}

/** Whether a failed sign-in may come from a wrong Client ID: not when Spotify failed or was out of reach, or was never asked. */
export function mayBeClientId(err: unknown): boolean {
	return !(err instanceof AuthError && (err.code === "network" || err.code === "unavailable"));
}

async function prepareAuthorizeUrl(id: string, redirectUri: string, state = randomString(32, ALPHANUMERIC)): Promise<string> {
	const verifier = randomString(64);
	const pending: PendingLogin = { verifier, state, redirectUri, createdAt: Date.now() };
	writeJSON(PENDING_KEY, pending);
	const params = new URLSearchParams({
		client_id: id,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge_method: "S256",
		code_challenge: await codeChallenge(verifier),
		state,
		scope: SCOPES.join(" "),
	});
	return `${AUTHORIZE_URL}?${params.toString()}`;
}

let desktopCancel: (() => void) | null = null;
let loginInFlight: Promise<void> | null = null;

/**
 * Start sign-in. Resolves once signed in (desktop) or once the redirect has started (web).
 * Calling it again while a sign-in is running returns the same attempt.
 */
export function beginLogin(): Promise<void> {
	loginInFlight ??= startLogin().finally(() => {
		loginInFlight = null;
	});
	return loginInFlight;
}

async function startLogin(): Promise<void> {
	useAuth.setState({ error: null, signInFailed: false });
	const id = clientId();
	if (!id) throw new AuthError("Add your Spotify Client ID first.", "no_client_id");
	if (!IS_DESKTOP) {
		window.location.assign(await prepareAuthorizeUrl(id, webRedirectUri()));
		return;
	}
	const previous = useAuth.getState().status;
	useAuth.setState({ status: "signing-in", manualUrl: null });
	try {
		const state = randomString(32, ALPHANUMERIC);
		// Cancel can be pressed while the listener still waits for its port: it stops as soon as it can.
		let early = false;
		desktopCancel = () => {
			early = true;
		};
		const listener = await desktopOAuthListen(DESKTOP_SIGN_IN_PORT, state).catch((err: unknown) => {
			// Another app has the port, say: Spotify never heard of this sign-in, nor of its Client ID.
			throw new AuthError(err instanceof Error ? err.message : String(err), "unavailable");
		});
		desktopCancel = listener.cancel;
		if (early) {
			listener.cancel();
			await listener.waitForCallback;
		}
		// The address registered in the Spotify app, which the listener just bound.
		const url = await prepareAuthorizeUrl(id, DESKTOP_REDIRECT_URI, state);
		// If no browser could be opened, keep listening and let the user copy the link instead.
		if (!(await openExternal(url))) useAuth.setState({ manualUrl: url });
		await completeLogin(await listener.waitForCallback);
	} catch (err) {
		const cancelled = err instanceof Error && err.message === "Sign-in cancelled";
		// Cancelling (or failing) returns to where the user was: demo stays demo, a signed-in
		// user switching accounts stays signed in.
		const restore = previous === "demo" || (previous === "signed-in" && useAuth.getState().tokens) ? previous : "signed-out";
		// The listener has stopped, so this sign-in can't finish: don't report it as abandoned later
		// (nor on the page that hears it has ended just below).
		removeKey(PENDING_KEY);
		useAuth.setState({ status: restore, error: cancelled ? null : err instanceof Error ? err.message : String(err), signInFailed: !cancelled && mayBeClientId(err) });
		// The saved copy may have put back a sign-in while this one waited (read late after a
		// restart), which a sign-in in progress doesn't take over: take it now.
		followStoredSession(false);
		throw err;
	} finally {
		desktopCancel = null;
		useAuth.setState({ manualUrl: null });
	}
}

export function cancelLogin(): void {
	desktopCancel?.();
}

const OAUTH_ERRORS: Record<string, string> = {
	access_denied: "Spotify sign-in was cancelled.",
	invalid_scope: "Spotify rejected the requested permissions. Check your Spotify app settings.",
	invalid_client: "Spotify didn't recognise the Client ID. Check it and try again.",
	unauthorized_client: "This Spotify app isn't allowed to sign in this way. Check your Spotify app settings.",
	server_error: "Spotify had a problem signing you in. Please try again.",
	temporarily_unavailable: "Spotify is temporarily unavailable. Please try again shortly.",
};

/**
 * A token request still unanswered after this long counts as failed. Every API call waits for a
 * refresh in flight, so one that hung on a dropped connection would stall the whole app.
 */
const TOKEN_TIMEOUT_MS = 20_000;

/** POST to the token endpoint. The body is whatever JSON came back ({} if none). */
async function requestToken(params: Record<string, string>, offlineMessage: string): Promise<{ response: Response; data: Record<string, unknown> }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
	try {
		let response: Response;
		try {
			response = await fetch(TOKEN_URL, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams(params),
				signal: controller.signal,
			});
		} catch {
			throw new AuthError(offlineMessage, "network");
		}
		const data: unknown = await response.json().catch(() => ({}));
		return { response, data: data && typeof data === "object" ? (data as Record<string, unknown>) : {} };
	} finally {
		clearTimeout(timer);
	}
}

const expiresAt = (data: Record<string, unknown>) => Date.now() + (Number(data.expires_in) || 3600) * 1000;

/** Finish sign-in from the redirect URL (`?code=...&state=...` or `?error=...&state=...`). */
export async function completeLogin(callbackUrl: string): Promise<void> {
	const url = new URL(callbackUrl);
	const error = url.searchParams.get("error");
	const code = url.searchParams.get("code");
	const state = url.searchParams.get("state");
	const stored = readJSON<unknown>(PENDING_KEY, null);
	const pending = validPending(stored) ? stored : null;
	const fresh = Boolean(pending && Date.now() - pending.createdAt < PENDING_TTL);
	if (stored && !fresh) removeKey(PENDING_KEY);

	// Nothing in the URL is trusted until its state matches the sign-in we started.
	if (!state || !fresh || !pending || state !== pending.state) {
		throw new AuthError("This sign-in link is invalid or has expired. Please try again.", "state_mismatch");
	}
	removeKey(PENDING_KEY);
	if (error) throw new AuthError(OAUTH_ERRORS[error] ?? "Spotify couldn't complete sign-in. Please try again.", "denied");
	if (!code) throw new AuthError("This sign-in link is invalid or has expired. Please try again.", "state_mismatch");
	const id = clientId();
	if (!id) throw new AuthError("Add your Spotify Client ID first.", "no_client_id");

	const { response, data } = await requestToken(
		{ grant_type: "authorization_code", code, redirect_uri: pending.redirectUri, client_id: id, code_verifier: pending.verifier },
		"Can't reach Spotify. Check your connection and try again.",
	);
	// Spotify's accounts service failing is no sign of a wrong Client ID or redirect URI.
	if (response.status >= 500 || response.status === 429) {
		throw new AuthError("Spotify couldn't finish signing you in just now. Please try again in a moment.", "unavailable");
	}
	if (!response.ok || typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
		throw new AuthError(
			typeof data.error_description === "string" && data.error_description.length < 200
				? data.error_description
				: "Could not complete sign-in. Check the Client ID and redirect URI in your Spotify app.",
			"exchange_failed",
		);
	}
	newSession();
	saveTokens({
		accessToken: data.access_token,
		refreshToken: data.refresh_token,
		expiresAt: expiresAt(data),
		scope: typeof data.scope === "string" ? data.scope : "",
		login: randomString(16, ALPHANUMERIC),
		clientId: id,
	});
	// After the tokens: a tab still in the demo then moves straight to this sign-in.
	removeKey(DEMO_KEY);
}

/**
 * How long a refresh waits for the desktop app's saved copy to be read (`keptState.ts`): it may
 * hold a newer refresh token than the WebView, and spending the old one signs the user out.
 */
const KEPT_WAIT_MS = 20_000;

/** This sign-in's tokens as another tab has stored them, if it has a newer refresh token. */
function replacedElsewhere(tokens: Tokens): Tokens | null {
	const stored = storedTokens();
	return stored && sameLogin(stored, tokens) && stored.refreshToken !== tokens.refreshToken ? stored : null;
}

/** Held (shared) by every tab whose refresh Spotify hasn't answered yet, so that others can wait for it. */
const REFRESH_LOCK = "ss.auth-refresh";
/** Storage written by one tab reaches the others a moment later than the lock's release does. */
const STORAGE_LAG_MS = 300;

const tabLocks = () => (typeof navigator === "undefined" ? undefined : navigator.locks);

/** Hold the lock until `answer` is in and dealt with, without making the refresh wait for the lock. */
function holdRefreshLock(answer: Promise<unknown>): void {
	const settled = answer.catch(() => undefined);
	void tabLocks()?.request(REFRESH_LOCK, { mode: "shared" }, () => settled).catch(() => undefined);
}

/**
 * Two tabs reach the token's expiry together (a laptop waking up), and the one Spotify refuses can
 * hear so before the other's new tokens have arrived: wait until no tab is refreshing, or signing
 * out here would sign out both. No longer than a refresh can take, though: a tab the system has
 * suspended keeps its lock, and every request here would wait with it.
 */
async function otherTabsRefreshed(): Promise<void> {
	const locks = tabLocks();
	if (!locks) return;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
	await locks.request(REFRESH_LOCK, { signal: controller.signal }, () => undefined).catch(() => undefined);
	clearTimeout(timer);
	await new Promise((resolve) => setTimeout(resolve, STORAGE_LAG_MS));
}

async function refresh(tokens: Tokens, epoch: number, retried = false): Promise<string> {
	const id = tokens.clientId ?? clientId();
	if (!id) throw new AuthError("Client ID missing", "no_client_id");
	const answer = requestToken(
		{ grant_type: "refresh_token", refresh_token: tokens.refreshToken, client_id: id },
		"Can't reach Spotify. Check your connection.",
	);
	holdRefreshLock(answer);
	const { response, data } = await answer;
	// The user signed out or switched account while this was in flight: drop the result.
	if (epoch !== sessionEpoch) throw new AuthError("Session changed", "cancelled");
	if (!response.ok || typeof data.access_token !== "string") {
		const refused = response.status === 400 || response.status === 401;
		// Another tab may have refreshed this sign-in first. Spotify rotates refresh tokens, so the
		// one sent here can be spent while that tab's new one works: carry on with it, don't sign out.
		let shared = replacedElsewhere(tokens);
		if (!shared && refused) {
			await otherTabsRefreshed();
			if (epoch !== sessionEpoch) throw new AuthError("Session changed", "cancelled");
			shared = replacedElsewhere(tokens);
		}
		if (shared) {
			useAuth.setState({ tokens: shared });
			if (shared.expiresAt - Date.now() > 60_000) return shared.accessToken;
			// A newer refresh token arrived meanwhile (the desktop app's saved copy, read late) but
			// its access token has expired too: refresh with it before giving up.
			if (!retried) return refresh(shared, epoch, true);
		}
		if (refused) {
			// Already signing in again (desktop): that goes on, with nothing to come back to if cancelled.
			if (useAuth.getState().status === "signing-in") dropTokens();
			else signOut("Your Spotify session expired. Please sign in again.");
			throw new AuthError("Session expired", "expired");
		}
		// Spotify's accounts service failing (5xx, 429): the sign-in still stands, try again later.
		throw new AuthError(`Spotify couldn't renew your sign-in just now (${response.status}).`, "unavailable");
	}
	const next: Tokens = {
		accessToken: data.access_token,
		// Spotify may rotate the refresh token; keep the old one when it doesn't.
		refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : tokens.refreshToken,
		expiresAt: expiresAt(data),
		scope: typeof data.scope === "string" ? data.scope : tokens.scope,
		...(tokens.login ? { login: tokens.login } : {}),
		...(tokens.clientId ? { clientId: tokens.clientId } : {}),
		...(tokens.account ? { account: tokens.account } : {}),
	};
	// Not while signing in again on the desktop: the refresh began before that, which still waits.
	if (useAuth.getState().status === "signing-in") {
		writeJSON(TOKENS_KEY, next);
		useAuth.setState({ tokens: next });
	} else saveTokens(next);
	return next.accessToken;
}

/** A valid access token, refreshed one minute before expiry. Concurrent callers share one refresh. */
export async function getAccessToken(forceRefresh = false): Promise<string> {
	const tokens = useAuth.getState().tokens;
	if (!tokens) throw new AuthError("Not signed in", "expired");
	if (!forceRefresh && tokens.expiresAt - Date.now() > 60_000) return tokens.accessToken;
	if (!keptRead()) {
		await whenKeptRead(KEPT_WAIT_MS);
		// The copy may have put back newer tokens for this sign-in (or another sign-in, which the
		// late restore takes over as a new session): never spend the old refresh token then.
		const stored = storedTokens();
		if (useAuth.getState().tokens === tokens && stored && sameLogin(stored, tokens) && stored.refreshToken !== tokens.refreshToken) {
			useAuth.setState({ tokens: stored });
		}
		if (useAuth.getState().tokens !== tokens) return getAccessToken(forceRefresh);
		// The copy says this sign-in is over (a sign-out the WebView lost) or holds another one: the
		// late restore is about to take that over, so this sign-in's refresh token isn't spent.
		if (keptRead() && (!stored || !sameLogin(stored, tokens))) throw new AuthError("Session changed", "cancelled");
	}
	// Another tab may have refreshed this sign-in already (a tab the browser froze misses the
	// news): use its token rather than spend a refresh token that Spotify may since have replaced.
	const shared = refreshing ? null : storedTokens();
	if (shared && sameLogin(shared, tokens) && shared.accessToken !== tokens.accessToken && shared.expiresAt - Date.now() > 60_000) {
		useAuth.setState({ tokens: shared });
		return shared.accessToken;
	}
	if (!refreshing || refreshing.epoch !== sessionEpoch) {
		const epoch = sessionEpoch;
		const promise = refresh(tokens, epoch).finally(() => {
			if (refreshing?.promise === promise) refreshing = null;
		});
		refreshing = { epoch, promise };
	}
	return refreshing.promise;
}

/**
 * Note which Spotify account the current sign-in is, from `/me` answered in `session` (an answer
 * from an earlier session, another account's perhaps, is dropped).
 */
export function rememberAccount(id: string, session: number): void {
	const { status, tokens } = useAuth.getState();
	if (session !== sessionEpoch || status !== "signed-in" || !tokens || tokens.account === id || !validAccount(id)) return;
	saveTokens({ ...tokens, account: id });
}

/** End the session a sign-in under way is about to replace, leaving that sign-in as it is. */
function dropTokens(): void {
	newSession();
	removeKey(TOKENS_KEY);
	useAuth.setState({ tokens: null, session: sessionEpoch });
}

export function signOut(message: string | null = null): void {
	newSession();
	removeKey(TOKENS_KEY);
	removeKey(PENDING_KEY);
	removeKey(DEMO_KEY);
	useAuth.setState({ status: "signed-out", tokens: null, error: message, signInFailed: false, session: sessionEpoch });
}

/**
 * Whether the session the saved copy put back into storage continues the one read at start-up:
 * nothing was signed in then (an emptied WebView), or it is the same sign-in (its newer tokens),
 * or the demo both times. Otherwise another account's state was loaded, and taking the restored
 * session must start a new one.
 */
export function storedSessionContinues(): boolean {
	const { status, tokens } = useAuth.getState();
	const stored = storedSession();
	if (status === "signed-out") return true;
	if (status === "demo") return stored.status === "demo";
	return Boolean(stored.status === "signed-in" && tokens && stored.tokens && sameLogin(tokens, stored.tokens));
}

/**
 * Desktop start-up, before the first render: take the session the saved copy put back into
 * storage, when it continues the one read at start-up (`storedSessionContinues`). Nothing has
 * run yet, so this is not a new session: stores that clear themselves on a new one (where songs
 * stopped) keep what was put back.
 */
export function takeStoredSession(): void {
	const stored = storedSession();
	useAuth.setState({ status: stored.status, tokens: stored.tokens, error: null, signInFailed: false });
}

export function enterDemo(): void {
	newSession();
	writeJSON(DEMO_KEY, true);
	useAuth.setState({ status: "demo", error: null, signInFailed: false, session: sessionEpoch });
}

/**
 * Take on what another tab of the app did to the session (tabs share localStorage). Otherwise a
 * tab left open keeps the account after a sign-out elsewhere and writes its tokens back on its
 * next refresh (signing the browser in again), keeps saving a history the other tab erased, and
 * puts the previous account's tokens back over a new sign-in. Also called once on desktop
 * start-up when the saved sign-in was put back (`otherTab` false: no "ended in another tab").
 */
export function followStoredSession(otherTab = true): void {
	const current = useAuth.getState();
	// A sign-in in progress here (desktop, which has a single window) settles by itself.
	if (current.status === "signing-in") return;
	const stored = storedSession();
	if (stored.tokens) {
		if (current.status === "signed-in" && current.tokens && sameLogin(current.tokens, stored.tokens)) {
			// The same sign-in, refreshed in the other tab: carry on with its tokens.
			if (current.tokens.refreshToken !== stored.tokens.refreshToken || current.tokens.accessToken !== stored.tokens.accessToken) {
				useAuth.setState({ tokens: stored.tokens });
			}
			return;
		}
		newSession();
		useAuth.setState({ status: "signed-in", tokens: stored.tokens, error: null, signInFailed: false, session: sessionEpoch });
		return;
	}
	if (stored.status === current.status) return;
	newSession();
	useAuth.setState({
		status: stored.status,
		tokens: null,
		error: stored.status === "signed-out" && otherTab ? "Your session ended in another Statsify tab." : null,
		signInFailed: false,
		session: sessionEpoch,
	});
}

if (typeof window !== "undefined") {
	window.addEventListener("storage", (event) => {
		// A null key means another tab cleared all of the app's storage.
		if (event.key === TOKENS_KEY || event.key === DEMO_KEY || event.key === null) followStoredSession();
	});
}

/**
 * A browser sign-in that went to Spotify less than 10 minutes ago and never came back. Spotify
 * shows a wrong Client ID or Redirect URI ("INVALID_CLIENT") on its own page and doesn't redirect,
 * so returning to Statsify with this still pending is the only sign of it.
 */
export function hasAbandonedSignIn(): boolean {
	const stored = readJSON<unknown>(PENDING_KEY, null);
	return validPending(stored) && Date.now() - stored.createdAt < PENDING_TTL;
}

/** Forget a sign-in that never came back (the person dismissed the hint about it). */
export function forgetAbandonedSignIn(): void {
	removeKey(PENDING_KEY);
}

/** The scope that lets Statsify create (private) playlists and add to private and collaborative ones. */
export const PLAYLIST_SCOPE = "playlist-modify-private";
/** The scope that lets Statsify add songs to the user's public playlists. */
export const PUBLIC_PLAYLIST_SCOPE = "playlist-modify-public";
/** The scope that lets Statsify save songs to Liked Songs and remove them. */
export const LIBRARY_SCOPE = "user-library-modify";

/**
 * The current session's number, bumped on every sign-in, sign-out and switch to the demo. Async
 * work notes it when it starts and drops its result if it has changed since.
 */
export function currentSession(): number {
	return sessionEpoch;
}

/**
 * Whether the current sign-in granted `scope`. People who signed in before Statsify asked for it
 * have a token without it and must sign in again. The demo can do everything; an unknown scope
 * list (empty) is let through, and Spotify's 403 says otherwise.
 */
export function hasScope(scope: string): boolean {
	const { status, tokens } = useAuth.getState();
	if (status === "demo") return true;
	if (!tokens) return false;
	return !tokens.scope || tokens.scope.split(/\s+/).includes(scope);
}
