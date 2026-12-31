import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { devlog } from "./lib/devlog";
import { installDevlog } from "./lib/devlogCapture";
import { onLateRestore, putBackRestored, restoreKeptState } from "./lib/keptState";
import { rehydrateStores } from "./lib/storage";
import { dropStrayClicks } from "./lib/strayClicks";
import { AppErrorBoundary } from "./pages/ErrorPage";
import { Framed } from "./pages/Framed";
import { prefetchFirstPage } from "./routes";
import { hasStart, loadStartPage } from "./settings/startRoute";
import { followStoredSession, storedSessionContinues, takeStoredSession, useAuth } from "./spotify/auth";
import "./styles/index.css";

/** Whether this is inside another page's frame. Some sandboxed frames refuse even to compare. */
function framed(): boolean {
	try {
		return window.top !== window.self;
	} catch {
		return true;
	}
}

const root = createRoot(document.getElementById("root")!);

// Another site framing the app could steer the signed-in user's clicks (clickjacking). A <meta> CSP
// can't set frame-ancestors, and static hosts don't always send headers.
if (framed()) {
	root.render(<Framed />);
} else {
	// First, so the developer log sees everything.
	installDevlog();
	devlog.event("app", `Statsify ${__APP_VERSION__} started`);
	dropStrayClicks();
	const { pathname, search, hash } = location;
	// The start page's code, if this address opens it rather than the Overview.
	void (
		pathname + search + hash === "/" && hasStart()
			? loadStartPage().then(
					(m) => m.resolveStartPath(),
					() => pathname,
				)
			: Promise.resolve(pathname)
	).then((first) => prefetchFirstPage(first, useAuth.getState().status === "signed-out"));
	void start();
}

/**
 * For another account's session, or one put back after the app was on screen: a new session, so
 * per-account state is reset. Stores that clear themselves on a new session get the restored values
 * back before they're read again.
 */
async function takeNewSession() {
	followStoredSession(false);
	putBackRestored();
	await rehydrateStores();
}

async function start() {
	// Desktop: put back the settings and sign-in the WebView's storage lost before the first render
	// reads them, or as soon as the saved copy answers if it is slow.
	try {
		onLateRestore(() => void takeNewSession());
		const restored = await restoreKeptState();
		if (restored.length > 0) {
			devlog.warn("storage", "The app's storage was behind its saved copy, which was put back", { keys: restored });
			if (storedSessionContinues()) {
				await rehydrateStores();
				takeStoredSession();
			} else await takeNewSession();
		}
	} finally {
		render();
	}
}

function render() {
	root.render(
		<StrictMode>
			<AppErrorBoundary>
				<Suspense fallback={null}>
					<App />
				</Suspense>
			</AppErrorBoundary>
		</StrictMode>,
	);
}
