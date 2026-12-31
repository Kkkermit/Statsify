import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, useEffect, useEffectEvent, type ReactNode } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { useMacWindowClose } from "./components/layout/useMacWindowClose";
import { ContextMenuLayer } from "./components/devlog/ContextMenuLayer";
import { DevlogLayer } from "./components/devlog/DevlogLayer";
import { useDevlogWatchers } from "./components/devlog/useDevlogWatchers";
import { TooltipLayer } from "./components/ui/Tooltips";
import { RouteErrorBoundary } from "./pages/ErrorPage";
import { useEntitySheet } from "./components/history/sheetStore";
import { useHistory } from "./history/store";
import { pages, prefetchLinks } from "./routes";
import { useScrollKeys } from "./lib/hooks";
import { useToasts } from "./lib/notify";
import { keptRead, whenKeptRead } from "./lib/keptState";
import { clearLibraryCache, clearLibraryCacheIfAny } from "./library/keptLists";
import { resetSyncStatus } from "./history/sync";
import { usePreview } from "./player/preview";
import { usePlayer } from "./player/store";
import { useApplySettings, useZoomShortcuts } from "./settings/apply";
import { StartRoute } from "./settings/startRoute";
import { closeImmersive, useWindowFullscreenSync } from "./visuals/fullscreen";
import { useAskedPage } from "./spotify/askedPage";
import { hasStoredSignIn, useAuth } from "./spotify/auth";
import { forgetAnswers, queryClient } from "./spotify/queries";
import { checkForUpdatesLater } from "./updates/later";

const Landing = lazy(pages.landing);
const Setup = lazy(pages.setup);
const Callback = lazy(pages.callback);
const Overview = lazy(pages.overview);
const Top = lazy(pages.top);
const Recent = lazy(pages.recent);
const StreamsPage = lazy(pages.streams);
const Insights = lazy(pages.insights);
const Library = lazy(pages.library);
const ReleasesPage = lazy(pages.releases);
const PlaylistPage = lazy(pages.playlist);
const ArtistPage = lazy(pages.artist);
const AlbumPage = lazy(pages.album);
const SearchPage = lazy(pages.search);
const NowPlaying = lazy(pages.nowPlaying);
const LyricsPage = lazy(pages.lyrics);
const ImportPage = lazy(pages.importHistory);
const SettingsPage = lazy(pages.settings);
const UpdatesPage = lazy(pages.updates);
const NotFound = lazy(pages.notFound);

/**
 * Signed-out visitors see the landing page at "/", can update the app, and are sent to "/" from anywhere else, with the
 * page they asked for, which opens once they're signed in.
 */
function RequireSession({ children }: { children: ReactNode }) {
	const status = useAuth((s) => s.status);
	const keepPage = useAuth((s) => s.keepPage);
	const asked = useAskedPage();
	const { pathname, search, hash } = useLocation();
	if (status === "signed-out") {
		if (pathname === "/updates") return <UpdatesPage />;
		return pathname === "/" ? <Landing /> : <Navigate to="/" replace state={keepPage ? { from: pathname + search + hash } : null} />;
	}
	if (status === "signed-in" && asked && pathname === "/") return <Navigate to={asked} replace />;
	return <>{children}</>;
}

/** Looks for new versions of the desktop app, signed in or not: a new version may be what fixes signing in. */
function UpdateChecks() {
	const navigate = useNavigate();
	const open = useEffectEvent(() => void navigate("/updates"));
	useEffect(() => checkForUpdatesLater(() => open()), []);
	return null;
}

/** Signed in or not: a sign-in that fails is what most needs a log. */
function DevlogWatchers() {
	useDevlogWatchers();
	return null;
}

const router = (
	<BrowserRouter>
		<DevlogWatchers />
		<UpdateChecks />
		<RouteErrorBoundary fullScreen>
			<Routes>
				<Route path="/callback" element={<Callback />} />
				<Route path="/setup" element={<Setup />} />
				<Route
					element={
						<RequireSession>
							<AppShell />
						</RequireSession>
					}
				>
					{/* A crash inside a page replaces only that page; navigation and the player stay usable. */}
					<Route
						element={
							<RouteErrorBoundary>
								<Outlet />
							</RouteErrorBoundary>
						}
					>
						{/* The Overview, or on a page load's first address, the page Statsify opens on. */}
						<Route index element={<StartRoute home={<Overview />} />} />
						<Route path="top/:kind?" element={<Top />} />
						<Route path="recent" element={<Recent />} />
						<Route path="streams" element={<StreamsPage />} />
						<Route path="insights" element={<Insights />} />
						<Route path="library" element={<Library />} />
						<Route path="releases" element={<ReleasesPage />} />
						<Route path="playlist/:id" element={<PlaylistPage />} />
						<Route path="artist/:id" element={<ArtistPage />} />
						<Route path="album/:id" element={<AlbumPage />} />
						<Route path="search" element={<SearchPage />} />
						<Route path="now-playing" element={<NowPlaying />} />
						<Route path="lyrics" element={<LyricsPage />} />
						<Route path="import" element={<ImportPage />} />
						<Route path="settings" element={<SettingsPage />} />
						<Route path="updates" element={<UpdatesPage />} />
						<Route path="*" element={<NotFound />} />
					</Route>
				</Route>
			</Routes>
		</RouteErrorBoundary>
	</BrowserRouter>
);

/**
 * Clears what belongs to an account whenever the session changes, even if its status doesn't:
 * another tab can sign in as someone else.
 */
function useSessionBoundary() {
	const status = useAuth((s) => s.status);
	const session = useAuth((s) => s.session);
	// Another version, or the desktop's saved copy alone, may have signed out: the kept lists are
	// still there then. Not decided before that copy is read, as it may put a sign-in back.
	useEffect(() => {
		let live = true;
		void whenKeptRead(20_000).then(() => {
			const now = useAuth.getState().status;
			if (live && keptRead() && (now === "signed-out" || now === "demo") && !hasStoredSignIn()) void clearLibraryCacheIfAny();
		});
		return () => {
			live = false;
		};
	}, []);
	useEffect(() => {
		return () => {
			forgetAnswers();
			useHistory.getState().reset();
			resetSyncStatus();
			usePlayer.getState().resetAll();
			const now = useAuth.getState().status;
			if (now === "signed-out" || now === "demo") void clearLibraryCache();
			// The sheet names songs by their index in this session's history.
			useEntitySheet.getState().close();
			usePreview.getState().close();
			void closeImmersive();
			// They name this session's music, and their buttons would act on the next one's.
			const { toasts, dismiss } = useToasts.getState();
			for (const { id, ofApp } of toasts) if (!ofApp) dismiss(id);
		};
	}, [status, session]);
}

export default function App() {
	useApplySettings();
	// Not in the app shell: the landing and set-up pages have a title bar and full screen too.
	useWindowFullscreenSync();
	useMacWindowClose();
	useZoomShortcuts();
	useScrollKeys();
	useSessionBoundary();
	useEffect(() => prefetchLinks(), []);
	return (
		<QueryClientProvider client={queryClient}>
			{router}
			<TooltipLayer />
			<ContextMenuLayer />
			<DevlogLayer />
		</QueryClientProvider>
	);
}
