import { ReleasesWidget } from "../releases/ReleasesWidget";
import type { WidgetProps } from "./registry";

/** New releases from your artists: the newest few of the period and kinds chosen on the New releases page. */
export function NewReleasesWidget({ options }: WidgetProps) {
	return <ReleasesWidget rows={options.rows} />;
}
