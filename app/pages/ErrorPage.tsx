import { Bug, CircleAlert, House, RotateCcw, WifiOff } from "lucide-react";
import { Component, useEffect, type ErrorInfo, type MouseEvent, type ReactNode } from "react";
import { useLocation } from "react-router";
import { devlog, openDevlog } from "../lib/devlog";
import { isChunkError } from "../lib/errors";
import { useDocumentTitle } from "../lib/hooks";

function describe(error: unknown): { title: string; detail: string; chunk: boolean } {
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
 * Load the app afresh on the Overview itself. A plain load of its address opens the start page when
 * one is set (startRoute.ts), which may be the page that failed: an address with a key of its own
 * isn't a page load's first, as after following the Overview link.
 */
function openOverview(e: MouseEvent) {
	if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
	e.preventDefault();
	window.history.pushState({ key: "overview", idx: 0 }, "", "/");
	window.location.reload();
}

/** Friendly, self-contained error screen (no data fetching, so it can't fail itself). */
function ErrorView({ error, fullScreen }: { error: unknown; fullScreen?: boolean }) {
	const info = describe(error);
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
					<a href="/" onClick={openOverview} className="inline-flex h-11 items-center gap-2 rounded-full border border-line-strong px-5 text-sm font-semibold hover:bg-surface-2">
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
	/** The address on screen: a new one gets a fresh start. */
	location?: unknown;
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
		if (this.state.error) return <ErrorView error={this.state.error} fullScreen={this.props.fullScreen} />;
		return this.props.children;
	}
}

/** Shows the error screen in place of routes that crash, until the user goes somewhere else. */
export function RouteErrorBoundary({ children, fullScreen }: { children: ReactNode; fullScreen?: boolean }) {
	return (
		<ErrorBoundary location={useLocation()} fullScreen={fullScreen}>
			{children}
		</ErrorBoundary>
	);
}

/** Last-resort boundary around the whole app (errors outside the router). */
export function AppErrorBoundary({ children }: { children: ReactNode }) {
	return <ErrorBoundary fullScreen>{children}</ErrorBoundary>;
}
