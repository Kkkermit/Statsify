import { Bug, CircleAlert, House, RotateCcw, WifiOff } from "lucide-react";
import { Component, useEffect, type ErrorInfo, type MouseEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { devlog, openDevlog } from "../lib/devlog";
import { isChunkError } from "../lib/errors";
import { useDocumentTitle } from "../lib/hooks";

function describeError(error: unknown): { title: string; detail: string; chunk: boolean } {
	if (isChunkError(error)) {
		return {
			title: "This page couldn't load",
			detail: "Part of the app couldn't be downloaded. Check your connection, then reload. If the app was just updated, reloading fixes this.",
			chunk: true,
		};
	}
	return {
		title: "Something went wrong",
		detail: "This screen hit an unexpected problem. Your data is safe. Reload to try again, or go back to the overview.",
		chunk: false,
	};
}

/**
 * Loads the app afresh on the Overview. A plain load of "/" opens the start page when one is set, which may be the page
 * that failed; an address with a key of its own isn't taken for a page load's first (startRoute.ts). Offline there is
 * nothing to load it from, only the browser's own error page: `goToOverview` moves to it inside the app.
 */
function openOverview(e: MouseEvent, goToOverview?: () => void) {
	if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
	e.preventDefault();
	if (goToOverview && !navigator.onLine) return goToOverview();
	window.history.pushState({ key: "overview", idx: 0 }, "", "/");
	window.location.reload();
}

/** Fetches nothing, so it can't fail itself. */
function ErrorView({ error, fullScreen, goToOverview }: { error: unknown; fullScreen?: boolean; goToOverview?: () => void }) {
	const info = describeError(error);
	useDocumentTitle(info.title);
	useEffect(() => {
		devlog.error("page", info.title, error);
	}, [error, info.title]);
	const message = error instanceof Error ? error.message : String(error ?? "");
	return (
		<div role="alert" className={fullScreen ? "grid min-h-dvh place-items-center bg-canvas px-6 text-fg" : "grid min-h-[60vh] place-items-center px-6"}>
			<div className="flex max-w-md flex-col items-center gap-4 text-center">
				<span aria-hidden className="grid size-14 place-items-center rounded-2xl bg-surface-2 text-accent-text">
					{info.chunk ? <WifiOff className="size-7" /> : <CircleAlert className="size-7" />}
				</span>
				<h1 tabIndex={-1} data-page-heading className="text-2xl font-extrabold tracking-tight outline-none">
					{info.title}
				</h1>
				<p className="leading-relaxed text-muted">{info.detail}</p>
				<div className="mt-2 flex flex-wrap justify-center gap-3">
					<button
						type="button"
						onClick={() => window.location.reload()}
						className="inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink hover:bg-accent-hover"
					>
						<RotateCcw aria-hidden className="size-4" /> Reload
					</button>
					<a href="/" onClick={(e) => openOverview(e, goToOverview)} className="inline-flex h-11 items-center gap-2 rounded-full border border-line-strong px-5 text-sm font-semibold hover:bg-surface-2">
						<House aria-hidden className="size-4" /> Go to overview
					</a>
					<button
						type="button"
						onClick={() => openDevlog("errors")}
						className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-fg"
					>
						<Bug aria-hidden className="size-4" /> Developer log
					</button>
				</div>
				{message ? (
					<details className="mt-2 w-full text-left text-xs text-subtle">
						<summary className="cursor-pointer">Technical details</summary>
						<pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-surface-2 p-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{message}</pre>
					</details>
				) : null}
			</div>
		</div>
	);
}

interface BoundaryProps {
	children: ReactNode;
	fullScreen?: boolean;
	/** The address on screen: a new one clears the error. */
	location?: unknown;
	goToOverview?: () => void;
}

class ErrorBoundary extends Component<BoundaryProps, { error: unknown; location: unknown }> {
	override state = { error: null, location: this.props.location };

	static getDerivedStateFromError(error: unknown) {
		return { error };
	}

	static getDerivedStateFromProps({ location }: BoundaryProps, state: { location: unknown }) {
		return location === state.location ? null : { error: null, location };
	}

	override componentDidCatch(error: unknown, info: ErrorInfo) {
		console.error("Unhandled UI error", error, info.componentStack);
	}

	override render() {
		if (this.state.error) return <ErrorView error={this.state.error} fullScreen={this.props.fullScreen} goToOverview={this.props.goToOverview} />;
		return this.props.children;
	}
}

/** The error screen in place of a page that crashed, until the user goes somewhere else. */
export function RouteErrorBoundary({ children, fullScreen }: { children: ReactNode; fullScreen?: boolean }) {
	const navigate = useNavigate();
	return (
		<ErrorBoundary location={useLocation()} fullScreen={fullScreen} goToOverview={() => void navigate("/")}>
			{children}
		</ErrorBoundary>
	);
}

/** Around the whole app, for errors outside the router. */
export function AppErrorBoundary({ children }: { children: ReactNode }) {
	return <ErrorBoundary fullScreen>{children}</ErrorBoundary>;
}
