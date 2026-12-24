import { History, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { hasListening } from "../../history/dataset";
import { useHistory } from "../../history/store";
import { HistoryUnavailable } from "../history/HistoryUnavailable";
import { ImportPrompt } from "../history/ImportPrompt";
import { useHistoryPhase } from "../history/useHistoryPhase";
import { ErrorState } from "../ui/Feedback";

/**
 * What a widget made from the listening history shows until it can draw: the shape of its figures
 * while the history opens, the reason (with Try again) when it can't, and the nudge to import one
 * when there are no plays yet. Never "nothing played" before the history has opened.
 */
export function HistoryGate({
	prompt,
	skeleton,
	children,
}: {
	/** Why importing helps this widget. */
	prompt: string;
	/** The widget's shape while the history opens. */
	skeleton: ReactNode;
	children: ReactNode;
}) {
	const phase = useHistoryPhase();
	const listening = useHistory((s) => hasListening(s.dataset));
	if (phase.phase === "loading")
		return (
			<div role="status" aria-label="Loading">
				{skeleton}
			</div>
		);
	if (phase.phase === "error") return <ErrorState error={phase.error} onRetry={phase.retry} />;
	if (phase.phase === "unavailable") return <HistoryUnavailable />;
	if (!listening)
		return (
			<ImportPrompt icon={<History />} buttonIcon={<Upload aria-hidden className="size-4" />}>
				{prompt}
			</ImportPrompt>
		);
	return children;
}
