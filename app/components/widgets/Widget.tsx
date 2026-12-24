import { Component, memo, Suspense, use, type ReactNode } from "react";
import { announce } from "../../lib/notify";
import { setOverviewWidgets, useLayout, type WidgetInstance } from "../../settings/layout";
import { widgetOptions } from "../../settings/widgetOptions";
import { Button } from "../ui/Button";
import { ErrorState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { loadExtraWidgets, retryExtraWidgets, WIDGETS, type WidgetProps } from "./registry";

/**
 * The default six come with the page; any other waits for extraWidgets.ts (a failed fetch is tried
 * again on Retry). Each gets its options checked, so none reads them as stored.
 */
function Draw({ widget, day }: Omit<WidgetProps, "options">) {
	const Drawn = WIDGETS[widget.type].Component ?? use(loadExtraWidgets()).EXTRA_WIDGETS[widget.type];
	return Drawn ? <Drawn widget={widget} day={day} options={widgetOptions(widget)} /> : null;
}

/**
 * One widget's failure stays with that widget: the rest of the Overview, the player and navigation
 * keep working, and it offers Try again and Remove.
 */
class WidgetBoundary extends Component<
	{ widget: WidgetInstance; children: ReactNode },
	{ error: { cause: unknown } | null }
> {
	override state: { error: { cause: unknown } | null } = { error: null };

	static getDerivedStateFromError(cause: unknown) {
		return { error: { cause } };
	}

	override render() {
		const { widget, children } = this.props;
		if (!this.state.error) return children;
		const { title } = WIDGETS[widget.type];
		return (
			<Section id={`${widget.id}-failed`} title={title}>
				<div className="card pb-6">
					<ErrorState
						error={this.state.error.cause}
						onRetry={() => {
							retryExtraWidgets();
							this.setState({ error: null });
						}}
					/>
					<div className="-mt-6 flex justify-center">
						<Button
							variant="ghost"
							size="sm"
							onClick={() => {
								setOverviewWidgets(useLayout.getState().overview.filter((w) => w.id !== widget.id));
								// The button goes with the widget: focus goes to the page's heading rather than being lost.
								document.querySelector<HTMLElement>("[data-page-heading]")?.focus();
								announce(`Removed ${title}. Customise adds it again.`);
							}}
						>
							Remove from Overview
						</Button>
					</div>
				</div>
			</Section>
		);
	}
}

/**
 * One widget of the Overview, inside its own error boundary; an extra widget shows rows of
 * placeholders while its code is on its way. Memoised: the page's clock (its greeting) moves every
 * minute, and a widget needn't be drawn again for that.
 */
export const Widget = memo(function Widget({ widget, day }: Omit<WidgetProps, "options">) {
	return (
		<WidgetBoundary widget={widget}>
			<Suspense fallback={<SkeletonRows rows={3} />}>
				<Draw widget={widget} day={day} />
			</Suspense>
		</WidgetBoundary>
	);
});
