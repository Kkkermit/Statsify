import { QueryClientProvider } from "@tanstack/react-query";
import { domMin, LazyMotion, MotionConfig } from "framer-motion";
import { lazy, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { useMacWindowClose } from "./components/layout/useMacWindowClose";
import { ContextMenu } from "./components/devlog/ContextMenu";
import { DevlogLayer } from "./components/devlog/DevlogLayer";
import { TooltipLayer } from "./components/ui/Tooltips";
import { RouteErrorBoundary } from "./pages/ErrorPage";
import { useEntitySheet } from "./components/history/sheetStore";
import { useHistory } from "./history/store";
import { pages } from "./routes";
import { useScrollKeys } from "./lib/hooks";
import { keptRead, whenKeptRead } from "./lib/keptState";
import { clearLibraryCache, clearLibraryCacheIfAny } from "./library/keptLists";
import { resetSyncStatus } from "./history/sync";
import { usePreview } from "./player/preview";
import { usePlayer } from "./player/store";
import { useApplySettings, useReducedMotion, useZoomShortcuts } from "./settings/apply";
import { StartRoute } from "./settings/startRoute";
import { closeImmersive, useWindowFullscreenSync } from "./visuals/fullscreen";
import { hasStoredSignIn, useAuth } from "./spotify/auth";
import { queryClient } from "./spotify/queries";

// Loaders shared with prefetching (routes.ts): a page fetched on hover or while idle is ready here.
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
const NotFound = lazy(pages.notFound);

/** Signed-out visitors see the landing page at "/" and are sent there from anywhere else. */
function RequireSession({ children }: { children: ReactNode }) {
	const status = useAuth((s) => s.status);
	const location = useLocation();
	if (status === "signed-out" || status === "signing-in") {
		return location.pathname === "/" ? <Landing /> : <Navigate to="/" replace />;
	}
	return <>{children}</>;
}

const router = (
	<BrowserRouter>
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
						<Route path="top" element={<Navigate to="/top/tracks" replace />} />
						<Route path="top/:kind" element={<Top />} />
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
						<Route path="*" element={<NotFound />} />
					</Route>
				</Route>
			</Routes>
		</RouteErrorBoundary>
	</BrowserRouter>
);

/**
 * Wipe per-account state whenever the session changes (sign in/out, demo on/off), including a
 * change that keeps the status: another tab signing in as someone else.
 */
function useSessionBoundary() {
	const status = useAuth((s) => s.status);
	const session = useAuth((s) => s.session);
	// A sign-out this app never saw (made in another version, or one only the desktop's saved copy
	// holds) left the account's kept lists behind: once the saved state is in, a start without a
	// sign-in keeps none. A saved copy that answered after the app went on screen signed out may
	// have just put the sign-in back, which the app takes only after this hears the copy is in.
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
			queryClient.clear();
			useHistory.getState().reset();
			resetSyncStatus();
			usePlayer.getState().resetAll();
			// What this device kept of the account's library goes when its sign-in ends, not while a new
			// one is under way (desktop): cancelled, the same sign-in carries on.
			const now = useAuth.getState().status;
			if (now === "signed-out" || now === "demo") void clearLibraryCache();
			// The details sheet names songs by their index in this session's history: other songs in the next one.
			useEntitySheet.getState().close();
			// Nor does a song left previewing play to the next account (or the demo), nor does the
			// full-screen player left open cover the page the next session opens on.
			usePreview.getState().close();
			void closeImmersive();
		};
	}, [status, session]);
}

export default function App() {
	useApplySettings();
	// Here rather than in the app shell: the title bar (and the solid full-screen page) shows on
	// the landing and set-up pages too, and the window can go full screen there (on a Mac, the
	// green button).
	useWindowFullscreenSync();
	useMacWindowClose();
	useZoomShortcuts();
	useScrollKeys();
	useSessionBoundary();
	const reduced = useReducedMotion();
	return (
		<QueryClientProvider client={queryClient}>
			<LazyMotion features={domMin} strict>
				<MotionConfig reducedMotion={reduced ? "always" : "never"}>
					{router}
					<TooltipLayer />
					<ContextMenu />
					<DevlogLayer />
				</MotionConfig>
			</LazyMotion>
		</QueryClientProvider>
	);
}
