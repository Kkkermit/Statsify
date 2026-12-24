import { useState } from "react";
import { useMediaQuery } from "../../lib/hooks";
import { ACCENT_PRESETS } from "../../settings/accent";
import { resolveTheme } from "../../settings/apply";
import { useColors, type TintStrength } from "../../settings/colors";
import { useSettings } from "../../settings/store";
import { Segmented } from "../ui/Controls";
import { ColourPicker, type ColourPreset } from "./ColourPicker";
import { SettingRow } from "./SettingsLayout";

/** Mono is no hue at all: as a tint it would change nothing. */
const TINT_PRESETS = ACCENT_PRESETS.filter((p) => p.id !== "white");

/** The tint's or the charts' own colour. It's kept as a colour, not a preset: one that matches a preset shows as that preset. */
function OwnColour({
	value,
	onChange,
	presets,
	...text
}: {
	label: string;
	customLabel: string;
	description: string;
	value: string;
	onChange: (hex: string) => void;
	presets: readonly ColourPreset[];
}) {
	// Kept while its fields are open: turning the hue may pass through a preset's colour on the way.
	const [custom, setCustom] = useState(() => !presets.some((p) => p.color === value));
	const preset = custom ? undefined : presets.find((p) => p.color === value);
	return (
		<ColourPicker
			{...text}
			presets={presets}
			chosen={preset?.id ?? "custom"}
			custom={value}
			onChoose={(id) => {
				const picked = presets.find((p) => p.id === id);
				setCustom(!picked);
				if (picked) onChange(picked.color);
			}}
			onCustom={onChange}
		/>
	);
}

/**
 * Where the colours come from (settings/colors.ts): the accent from your choice or the playing
 * song's cover, a tint in the background and panels, and a chart colour of its own. Rows of the
 * Appearance group, under the accent picker.
 */
export function ColourSettings() {
	const c = useColors();
	const themeId = useSettings((s) => s.theme);
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const contrast = resolveTheme(themeId, prefersLight) === "contrast";

	return (
		<>
			<SettingRow
				label="Accent from"
				description={
					contrast
						? "Not used with High contrast, which keeps your own accent."
						: "Album follows the colours of the song that's playing. Your own accent comes back when nothing plays, or a cover is black and white."
				}
			>
				<Segmented
					size="sm"
					label="Accent from"
					value={c.accentFrom}
					onChange={(v) => c.set("accentFrom", v)}
					options={[
						{ value: "choice", label: "Your colour" },
						{ value: "album", label: "Album" },
					]}
				/>
			</SettingRow>
			<SettingRow
				label="Background tint"
				description={
					contrast
						? "Not used with High contrast, which keeps its black background."
						: "A hint of colour in the background, panels and borders. Text keeps its contrast."
				}
			>
				<Segmented
					size="sm"
					label="Background tint"
					value={c.tint}
					onChange={(v) => c.set("tint", v)}
					options={[
						{ value: "off", label: "Off" },
						{ value: "choice", label: "Your colour" },
						{ value: "album", label: "Album" },
					]}
				/>
			</SettingRow>
			{c.tint === "choice" ? (
				<OwnColour
					label="Tint colour"
					customLabel="Custom tint colour"
					description="The hue the background takes. Light and dark stay as the theme has them."
					value={c.tintColor}
					onChange={(hex) => c.set("tintColor", hex)}
					presets={TINT_PRESETS}
				/>
			) : null}
			{c.tint !== "off" ? (
				<SettingRow
					label="Tint strength"
					description="How much colour the background takes. Strong may be softened to keep text readable."
				>
					<Segmented
						size="sm"
						label="Tint strength"
						value={String(c.tintStrength)}
						onChange={(v) => c.set("tintStrength", Number(v) as TintStrength)}
						options={[
							{ value: "1", label: "Subtle" },
							{ value: "2", label: "Medium" },
							{ value: "3", label: "Strong" },
						]}
					/>
				</SettingRow>
			) : null}
			<SettingRow label="Chart colour" description="Charts and heatmaps: in the accent, or in a colour of their own.">
				<Segmented
					size="sm"
					label="Chart colour"
					value={c.chartFrom}
					onChange={(v) => c.set("chartFrom", v)}
					options={[
						{ value: "accent", label: "Accent" },
						{ value: "choice", label: "Your colour" },
					]}
				/>
			</SettingRow>
			{c.chartFrom === "choice" ? (
				<OwnColour
					label="Your chart colour"
					customLabel="Custom chart colour"
					description="Made lighter or darker where needed, so bars and heatmaps stand out on every theme."
					value={c.chartColor}
					onChange={(hex) => c.set("chartColor", hex)}
					presets={ACCENT_PRESETS}
				/>
			) : null}
			{contrast ? (
				<p className="py-4 text-sm text-muted">
					<span className="font-medium text-fg">High contrast keeps its own colours.</span> Album colours and the
					background tint are off while it's on. Your accent and chart colour still apply, made as bright as High
					contrast needs.
				</p>
			) : null}
		</>
	);
}
