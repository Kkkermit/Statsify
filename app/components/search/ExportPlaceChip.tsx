import type { ComponentProps } from "react";
import { useKeptData } from "../../accountData/store";
import { PlaceChip } from "./PlaceChip";

/** A place that shows a part of a data export. */
export default function ExportPlaceChip(props: Omit<ComponentProps<typeof PlaceChip>, "missing">) {
	const { data, loading, error } = useKeptData();
	const recaps = data?.parts.recaps;
	const here =
		props.place.needs === "wrapped"
			? recaps?.wrapped.length
			: recaps?.weeks.length || recaps?.months.length || recaps?.moments.length;
	return <PlaceChip {...props} missing={!here && !loading && !error} />;
}
