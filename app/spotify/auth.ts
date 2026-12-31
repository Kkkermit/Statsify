/**
 * Spotify sign-in (Authorization Code + PKCE) and token lifecycle. The web build redirects to Spotify
 * and back to /callback; the desktop app opens the user's browser and receives the redirect on a
 * loopback listener in the Rust shell.
 */
import { create } from "zustand";
import { DESKTOP_REDIRECT_URI, DESKTOP_SIGN_IN_PORT, envClientId, IS_DESKTOP, isValidClientId, webRedirectUri } from "../lib/env";
import { keptRead, whenKeptRead } from "../lib/keptState";
import { desktopOAuthListen, openExternal } from "../lib/platform";
import { sleep } from "../lib/sleep";
import { readJSON, removeKey, writeJSON } from "../lib/storage";
import { useSettings } from "../settings/store";
import { pageAddress } from "./askedPage";
import { codeChallenge, randomString } from "./pkce";

/** Creating private playlists, and adding to private and collaborative ones. */
export const PLAYLIST_SCOPE = "playlist-modify-private";
/** Adding songs to the user's own public playlists. */
export const PUBLIC_PLAYLIST_SCOPE = "playlist-modify-public";
/** Liking and unliking songs. */
export const LIBRARY_SCOPE = "user-library-modify";
/**
 * Spotify's Web Playback SDK refuses a token without both (and `user-read-private`). Statsify never
 * reads the address.
 */
export const WEB_PLAYER_SCOPES = ["streaming", "user-read-email"];

/** Least privilege: only what a feature uses. */
const SCOPES = [
	"user-read-private",
	"user-top-read",
	"user-read-recently-played",
	"user-library-read",
	"playlist-read-private",
	"playlist-read-collaborative",
	PLAYLIST_SCOPE,
	PUBLIC_PLAYLIST_SCOPE,
	LIBRARY_SCOPE,
	"user-follow-read",
	"user-read-playback-state",
	"user-modify-playback-state",
	"user-read-currently-playing",
	// Desktop WebViews have no DRM, so nothing plays there.
	...(IS_DESKTOP ? [] : WEB_PLAYER_SCOPES),
];

const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const TOKENS_KEY = "ss.auth";
const PENDING_KEY = "ss.auth.pending";
const DEMO_KEY = "ss.demo";
const PENDING_TTL = 10 * 60_000;
const ALPHANUMERIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

interface Tokens {
	accessToken: string;
	refreshToken: string;
	expiresAt: number;
	scope: string;
	/** Kept through refreshes, to tell this sign-in refreshed in another tab from a different one. Absent in older sign-ins. */
	login?: string;
	/**
	 * The Client ID that issued these tokens, the only one that can refresh them (the saved ID may be
	 * a new one, to sign in with). Older sign-ins have none and refresh with the saved ID.
	 */
	clientId?: string;
	/** The Spotify account (`/me`), so that its history and folders open before Spotify answers. */
	account?: string;
}

interface PendingLogin {
	verifier: string;
	state: string;
	redirectUri: string;
	createdAt: number;
	/** The page to open once signed in, rather than the start page. */
	page?: string;
}

type AuthStatus = "signed-out" | "signed-in" | "demo";

interface AuthStore {
	status: AuthStatus;
	tokens: Tokens | null;
	/** Desktop: a sign-in waits for the browser. `status` stays as it is, app and all, until it completes. */
	signingIn: boolean;
	error: string | null;
	/** `error` is from a failed sign-in, not an ended session: a wrong Client ID or Redirect URI may be the cause. */
	signInFailed: boolean;
	/** Whether signing in opens the page asked for while signed out: not once the user has signed out themselves. */
	keepPage: boolean;
	/** Desktop: the consent URL, shown for copying if the browser couldn't be opened. */
	manualUrl: string | null;
	/** `currentSession()`, as state: it changes with every session, even one that keeps the status. */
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

/** Only the fields Statsify wrote, of the types it wrote. */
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

function storedSession(): Pick<AuthStore, "status" | "tokens"> {
	if (readJSON<unknown>(DEMO_KEY, false) === true) return { status: "demo", tokens: null };
	const tokens = storedTokens();
	return tokens ? { status: "signed-in", tokens } : { status: "signed-out", tokens: null };
}

const sameLogin = (a: Tokens, b: Tokens) => (a.login ?? "") === (b.login ?? "");

const usable = (tokens: Tokens) => tokens.expiresAt - Date.now() > 60_000;

/** Whether storage holds a sign-in, perhaps one the saved copy has just put back and the app hasn't taken yet. */
export function hasStoredSignIn(): boolean {
	return storedSession().status === "signed-in";
}

export const useAuth = create<AuthStore>()((set) => ({
	...storedSession(),
	signingIn: false,
	error: null,
	signInFailed: false,
	keepPage: true,
	manualUrl: null,
	session: 0,
	setError: (error) => set({ error, signInFailed: false }),
}));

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
	useAuth.setState({ tokens });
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

/** Whether a failed sign-in may come from a wrong Client ID, rather than from Spotify failing or never being asked. */
export function mayBeClientId(err: unknown): boolean {
	return !(err instanceof AuthError && (err.code === "network" || err.code === "unavailable"));
}

async function prepareAuthorizeUrl(id: string, redirectUri: string, state = randomString(32, ALPHANUMERIC), page: string | null = null): Promise<string> {
	const verifier = randomString(64);
	const pending: PendingLogin = { verifier, state, redirectUri, createdAt: Date.now(), ...(page ? { page } : {}) };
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

let cancelCurrent: (() => void) | null = null;
/** Counts up as a sign-in is cancelled, so that an answer Spotify still sends doesn't complete it. */
let attempts = 0;
let loginInFlight: Promise<boolean> | null = null;

/** Then Connect works again: the user may have stopped the page from loading. */
const LEAVING_MS = 5_000;

/**
 * Spotify's page can take seconds to come up, with this one still here to be clicked: each click would
 * start over, and leave with a `state` that the next has already replaced. Resolves if the page stays.
 */
function leaveForSpotify(url: string): Promise<void> {
	window.location.assign(url);
	return new Promise((resolve) => {
		setTimeout(resolve, LEAVING_MS);
		// Back again, with the page as it was left.
		window.addEventListener("pageshow", (event) => {
			if (!event.persisted) return;
			cancelCurrent = null;
			resolve();
		});
		cancelCurrent = () => {
			removeKey(PENDING_KEY);
			// Only another page load calls that one off: `window.stop()` would drop the app's own code on its way too.
			window.location.replace("/");
			resolve();
		};
	});
}

/**
 * Resolves with true once signed in (desktop), or with false on the web, where the page leaves for
 * Spotify's and `/callback` opens `page` (null: the start page). Called again while a sign-in is
 * running, returns the same attempt.
 */
export function beginLogin(page: string | null = null): Promise<boolean> {
	loginInFlight ??= startLogin(page).finally(() => {
		loginInFlight = null;
	});
	return loginInFlight;
}

async function startLogin(page: string | null): Promise<boolean> {
	useAuth.setState({ error: null, signInFailed: false });
	const id = clientId();
	if (!id) throw new AuthError("Add your Spotify Client ID first.", "no_client_id");
	if (!IS_DESKTOP) {
		await leaveForSpotify(await prepareAuthorizeUrl(id, webRedirectUri(), undefined, page));
		return false;
	}
	useAuth.setState({ signingIn: true, manualUrl: null });
	try {
		const state = randomString(32, ALPHANUMERIC);
		// Cancel can be pressed while the listener still waits for its port.
		let early = false;
		cancelCurrent = () => {
			early = true;
		};
		const listener = await desktopOAuthListen(DESKTOP_SIGN_IN_PORT, state).catch((err: unknown) => {
			// Another app has the port, say: Spotify was never asked.
			throw new AuthError(err instanceof Error ? err.message : String(err), "unavailable");
		});
		cancelCurrent = listener.cancel;
		if (early) {
			listener.cancel();
			await listener.waitForCallback;
		}
		const url = await prepareAuthorizeUrl(id, DESKTOP_REDIRECT_URI, state);
		// With no browser to open, keep listening and let the user copy the link.
		if (!(await openExternal(url))) useAuth.setState({ manualUrl: url });
		const callback = await listener.waitForCallback;
		// Cancel works while Spotify answers too.
		const cancelled = new Promise<never>((_, reject) => {
			cancelCurrent = () => reject(new Error("Sign-in cancelled"));
		});
		await Promise.race([completeLogin(callback), cancelled]);
		return true;
	} catch (err) {
		const cancelled = err instanceof Error && err.message === "Sign-in cancelled";
		// Before the pages hear that the sign-in has ended, or they'd offer it as one that never came back.
		removeKey(PENDING_KEY);
		// Whoever opened the demo meanwhile has given up on it.
		if (useAuth.getState().signingIn) {
			// Cancelled, what's left to say is why the session ended meanwhile, if it did.
			useAuth.setState(cancelled ? { signingIn: false } : { signingIn: false, error: err instanceof Error ? err.message : String(err), signInFailed: mayBeClientId(err) });
		}
		throw err;
	} finally {
		cancelCurrent = null;
		useAuth.setState({ manualUrl: null });
	}
}

export function cancelLogin(): void {
	attempts++;
	cancelCurrent?.();
}

const OAUTH_ERRORS: Record<string, string> = {
	access_denied: "Spotify sign-in was cancelled.",
	invalid_scope: "Spotify rejected the requested permissions. Check your Spotify app settings.",
	invalid_client: "Spotify didn't recognise the Client ID. Check it and try again.",
	invalid_grant: "Spotify didn't accept this sign-in. Please try again.",
	unauthorized_client: "This Spotify app isn't allowed to sign in this way. Check your Spotify app settings.",
	server_error: "Spotify had a problem signing you in. Please try again.",
	temporarily_unavailable: "Spotify is temporarily unavailable. Please try again shortly.",
};

/** Every API call waits for a refresh in flight, so one hung on a dropped connection would stall the app. */
const TOKEN_TIMEOUT_MS = 20_000;

/** `data` is `{}` when no JSON came back. */
async function requestToken(params: Record<string, string>, offlineMessage: string): Promise<{ response: Response; data: Record<string, unknown> }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(new DOMException("Spotify didn't answer in time.", "TimeoutError")), TOKEN_TIMEOUT_MS);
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

/** The page the sign-in under way (web) is to open. Read before `completeLogin`, which uses that sign-in up. */
export function pageAfterSignIn(): string | null {
	const stored = readJSON<unknown>(PENDING_KEY, null);
	return validPending(stored) ? pageAddress(stored.page) : null;
}

/** Finishes a sign-in from its redirect URL (`?code=...&state=...` or `?error=...&state=...`). */
export async function completeLogin(callbackUrl: string): Promise<void> {
	const attempt = attempts;
	const url = new URL(callbackUrl);
	const error = url.searchParams.get("error");
	const code = url.searchParams.get("code");
	const state = url.searchParams.get("state");
	const stored = readJSON<unknown>(PENDING_KEY, null);
	const pending = validPending(stored) ? stored : null;
	const fresh = Boolean(pending && Date.now() - pending.createdAt < PENDING_TTL);
	if (stored && !fresh) removeKey(PENDING_KEY);

	// Nothing in the URL is trusted until its state matches the sign-in started here.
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
	if (attempt !== attempts) throw new AuthError("Sign-in cancelled", "cancelled");
	if (response.status >= 500 || response.status === 429) {
		throw new AuthError("Spotify couldn't finish signing you in just now. Please try again in a moment.", "unavailable");
	}
	if (!response.ok || typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
		throw new AuthError(
			OAUTH_ERRORS[String(data.error)] ?? "Couldn't finish signing you in. Check the Client ID and Redirect URI in your Spotify app.",
			"exchange_failed",
		);
	}
	newSession();
	const tokens: Tokens = {
		accessToken: data.access_token,
		refreshToken: data.refresh_token,
		expiresAt: expiresAt(data),
		scope: typeof data.scope === "string" ? data.scope : "",
		login: randomString(16, ALPHANUMERIC),
		clientId: id,
	};
	writeJSON(TOKENS_KEY, tokens);
	useAuth.setState({ tokens, status: "signed-in", signingIn: false, error: null, signInFailed: false, session: sessionEpoch });
	// After the tokens, so a tab still in the demo moves straight to this sign-in.
	removeKey(DEMO_KEY);
}

/**
 * How long a refresh waits for the desktop app's saved copy (`keptState.ts`): it may hold a newer
 * refresh token, and spending the old one signs the user out.
 */
const KEPT_WAIT_MS = 20_000;

/** This sign-in's tokens in storage, if another tab (or the saved copy) put a newer refresh token there. */
function replacedElsewhere(tokens: Tokens): Tokens | null {
	const stored = storedTokens();
	return stored && sameLogin(stored, tokens) && stored.refreshToken !== tokens.refreshToken ? stored : null;
}

/** Held (shared) by every tab with a refresh in flight. */
const REFRESH_LOCK = "ss.auth-refresh";
/** A tab's storage writes reach the others a moment after its lock is released. */
const STORAGE_LAG_MS = 300;

const tabLocks = () => (typeof navigator === "undefined" ? undefined : navigator.locks);

/** Holds the lock until `answer` is in, without making the refresh wait for the lock. */
function holdRefreshLock(answer: Promise<unknown>): void {
	const settled = answer.catch(() => undefined);
	void tabLocks()?.request(REFRESH_LOCK, { mode: "shared" }, () => settled).catch(() => undefined);
}

/**
 * Waits until no tab is refreshing: of two that refresh together (a laptop waking up), the one
 * refused can hear so before the other's new tokens arrive, and signing out then would sign out both.
 * With a time limit, as a suspended tab keeps its lock.
 */
async function otherTabsRefreshed(): Promise<void> {
	const locks = tabLocks();
	if (!locks) return;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
	await locks.request(REFRESH_LOCK, { signal: controller.signal }, () => undefined).catch(() => undefined);
	clearTimeout(timer);
	await sleep(STORAGE_LAG_MS);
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
	assertSession(epoch);
	if (!response.ok || typeof data.access_token !== "string") {
		const refused = response.status === 400 || response.status === 401;
		// Spotify rotates refresh tokens: this one may be spent because another tab refreshed first.
		let shared = replacedElsewhere(tokens);
		if (!shared && refused) {
			await otherTabsRefreshed();
			assertSession(epoch);
			shared = replacedElsewhere(tokens);
		}
		if (shared) {
			useAuth.setState({ tokens: shared });
			if (usable(shared)) return shared.accessToken;
			// Its access token has expired too: refresh with the newer refresh token before giving up.
			if (!retried) return refresh(shared, epoch, true);
		}
		if (refused) {
			signOut("Your Spotify session expired. Please sign in again.", true);
			throw new AuthError("Session expired", "expired");
		}
		// 5xx or 429: the sign-in still stands.
		const error = new AuthError(`Spotify couldn't renew your sign-in just now (${response.status}).`, "unavailable");
		const failures = refreshPause?.epoch === epoch ? refreshPause.failures + 1 : 1;
		const asked = Number(response.headers.get("Retry-After")) || 0;
		const growing = Math.min(SHORT_PAUSE_S, 0.4 * 2 ** failures) * (0.8 + Math.random() * 0.2);
		const seconds = Math.min(MAX_REFRESH_PAUSE_S, Math.max(asked, growing));
		refreshPause = { epoch, error, failures, until: performance.now() + seconds * 1000 };
		throw error;
	}
	refreshPause = null;
	const next: Tokens = {
		accessToken: data.access_token,
		// Spotify doesn't always rotate it.
		refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : tokens.refreshToken,
		expiresAt: expiresAt(data),
		scope: typeof data.scope === "string" ? data.scope : tokens.scope,
		...(tokens.login ? { login: tokens.login } : {}),
		...(tokens.clientId ? { clientId: tokens.clientId } : {}),
		...(tokens.account ? { account: tokens.account } : {}),
	};
	saveTokens(next);
	return next.accessToken;
}

const MAX_REFRESH_PAUSE_S = 60;
/** Requests wait out a pause this short, so that Try again does something, and share what comes after it. */
const SHORT_PAUSE_S = 5;
/** After Spotify failed to refresh the tokens (5xx, 429): when to ask again, and what requests get in a long wait. */
let refreshPause: { epoch: number; error: AuthError; failures: number; until: number } | null = null;

async function refreshAfter(pauseMs: number, tokens: Tokens, epoch: number): Promise<string> {
	await sleep(pauseMs);
	assertSession(epoch);
	// Another tab may have refreshed them meanwhile.
	const latest = useAuth.getState().tokens ?? tokens;
	return latest !== tokens && usable(latest) ? latest.accessToken : refresh(latest, epoch);
}

/** A valid access token, refreshed a minute before expiry. Concurrent callers share one refresh. */
export async function getAccessToken(forceRefresh = false): Promise<string> {
	const tokens = useAuth.getState().tokens;
	if (!tokens) throw new AuthError("Not signed in", "expired");
	if (!forceRefresh && usable(tokens)) return tokens.accessToken;
	/** When it couldn't be refreshed: the token does until it expires, unless Spotify has refused it. */
	const lastMinute = (error: unknown) => {
		const unanswered = error instanceof AuthError && (error.code === "network" || error.code === "unavailable");
		if (unanswered && !forceRefresh && tokens.expiresAt > Date.now()) return tokens.accessToken;
		throw error;
	};
	if (!keptRead()) {
		await whenKeptRead(KEPT_WAIT_MS);
		const newer = replacedElsewhere(tokens);
		if (newer && useAuth.getState().tokens === tokens) useAuth.setState({ tokens: newer });
		if (useAuth.getState().tokens !== tokens) return getAccessToken(forceRefresh);
		const stored = storedTokens();
		// The copy holds a sign-out or another sign-in, which the late restore is about to take over.
		if (keptRead() && (!stored || !sameLogin(stored, tokens))) throw new AuthError("Session changed", "cancelled");
	}
	// Another tab may have refreshed already (a frozen tab misses the event).
	const shared = refreshing ? null : storedTokens();
	if (shared && sameLogin(shared, tokens) && shared.accessToken !== tokens.accessToken && usable(shared)) {
		useAuth.setState({ tokens: shared });
		return shared.accessToken;
	}
	if (!refreshing || refreshing.epoch !== sessionEpoch) {
		const epoch = sessionEpoch;
		const pauseMs = refreshPause?.epoch === epoch ? refreshPause.until - performance.now() : 0;
		if (refreshPause && pauseMs > 0) {
			if (!forceRefresh && tokens.expiresAt > Date.now()) return tokens.accessToken;
			if (pauseMs > SHORT_PAUSE_S * 1000) throw refreshPause.error;
		}
		const asking = pauseMs > 0 ? refreshAfter(pauseMs, tokens, epoch) : refresh(tokens, epoch);
		const promise = asking.finally(() => {
			if (refreshing?.promise === promise) refreshing = null;
		});
		refreshing = { epoch, promise };
	}
	return refreshing.promise.catch(lastMinute);
}

/** Notes the current sign-in's account, from `/me` answered in `session`. */
export function rememberAccount(id: string, session: number): void {
	const { status, tokens } = useAuth.getState();
	if (session !== sessionEpoch || status !== "signed-in" || !tokens || tokens.account === id || !validAccount(id)) return;
	saveTokens({ ...tokens, account: id });
}

/** `keepPage` when the session ended by itself: signing in then goes back to the page it was on. */
export function signOut(message: string | null = null, keepPage = false): void {
	newSession();
	removeKey(TOKENS_KEY);
	// The session expired while signing in again (desktop): that sign-in goes on.
	if (!useAuth.getState().signingIn) removeKey(PENDING_KEY);
	removeKey(DEMO_KEY);
	useAuth.setState({ status: "signed-out", tokens: null, error: message, signInFailed: false, keepPage, session: sessionEpoch });
}

/**
 * Whether the session the saved copy put back into storage continues the one read at start-up: the
 * same sign-in, the demo both times, or nothing signed in then (an emptied WebView). If not, taking
 * it must start a new session.
 */
export function storedSessionContinues(): boolean {
	const { status, tokens } = useAuth.getState();
	const stored = storedSession();
	if (status === "signed-out") return true;
	if (status === "demo") return stored.status === "demo";
	return Boolean(stored.status === "signed-in" && tokens && stored.tokens && sameLogin(tokens, stored.tokens));
}

/**
 * Desktop start-up, before the first render: take the session the saved copy put back, when
 * `storedSessionContinues`. Not as a new session, or stores that clear themselves on one would lose
 * what was put back with it.
 */
export function takeStoredSession(): void {
	const stored = storedSession();
	useAuth.setState({ status: stored.status, tokens: stored.tokens, error: null, signInFailed: false });
}

export function enterDemo(): void {
	newSession();
	writeJSON(DEMO_KEY, true);
	useAuth.setState({ status: "demo", signingIn: false, error: null, signInFailed: false, session: sessionEpoch });
	// Or the demo would end by itself when that sign-in does.
	cancelLogin();
}

/**
 * Take on what another tab did to the session. Otherwise a tab left open would write its tokens back
 * after a sign-out elsewhere, or over another account's sign-in. `otherTab` is false on desktop,
 * where the change comes from the saved copy.
 */
export function followStoredSession(otherTab = true): void {
	const current = useAuth.getState();
	const stored = storedSession();
	if (stored.tokens) {
		if (current.status === "signed-in" && current.tokens && sameLogin(current.tokens, stored.tokens)) {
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
		keepPage: false,
		session: sessionEpoch,
	});
}

if (typeof window !== "undefined") {
	window.addEventListener("storage", (event) => {
		// A null key: another tab cleared all of the app's storage.
		if (event.key === TOKENS_KEY || event.key === DEMO_KEY || event.key === null) followStoredSession();
	});
}

/**
 * A web sign-in still pending when the user is back on Statsify. Spotify shows a wrong Client ID or
 * Redirect URI on its own page and doesn't redirect, so this is the only sign of one.
 */
export function hasAbandonedSignIn(): boolean {
	const stored = readJSON<unknown>(PENDING_KEY, null);
	return validPending(stored) && Date.now() - stored.createdAt < PENDING_TTL;
}

export function forgetAbandonedSignIn(): void {
	removeKey(PENDING_KEY);
}

/** The current session's number. Async work notes it when it starts and drops its result if it has changed. */
export function currentSession(): number {
	return sessionEpoch;
}

/** Throws (`cancelled`, which the UI ignores) once `session` is no longer the current one. */
export function assertSession(session: number): void {
	if (session !== sessionEpoch) throw new AuthError("Session changed", "cancelled");
}

/**
 * Whether the current sign-in granted `scope`; sign-ins from before Statsify asked for it didn't.
 * With no scopes recorded the answer is yes, and Spotify's 403 says otherwise.
 */
export function hasScope(scope: string): boolean {
	const { status, tokens } = useAuth.getState();
	if (status === "demo") return true;
	if (!tokens) return false;
	return !tokens.scope || tokens.scope.split(/\s+/).includes(scope);
}
