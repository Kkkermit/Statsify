import { Check } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { cn } from "../../lib/cn";
import { useMediaQuery } from "../../lib/hooks";
import { ACCENT_PRESETS } from "../../settings/accent";
import { resolveTheme } from "../../settings/apply";
import { useColors, type TintStrength } from "../../settings/colors";
import { useSettings } from "../../settings/store";
import { Segmented } from "../ui/Controls";
import { CustomColour, RAINBOW, SWATCH } from "./AccentPicker";
import { SettingRow } from "./SettingsLayout";

type Preset = (typeof ACCENT_PRESETS)[number];

/** Mono is no hue at all: as a tint it would change nothing. */
const TINT_PRESETS = ACCENT_PRESETS.filter((p) => p.id !== "white");

/**
 * A colour of your own for one use (the tint, charts): the presets in a row, plus any colour. It
 * keeps a colour, not a preset: a colour that matches a preset shows as that preset.
 */
function ColourChoice({
	label,
	customLabel,
	description,
	value,
	onChange,
	presets,
}: {
	label: string;
	customLabel: string;
	description: string;
	value: string;
	onChange: (hex: string) => void;
	presets: readonly Preset[];
}) {
	const [custom, setCustom] = useState(() => !presets.some((p) => p.color === value));
	const groupRef = useRef<HTMLDivElement>(null);
	const options = [
		...presets.map((p) => ({ id: p.id as string, label: p.label, color: p.color })),
		{ id: "custom", label: "Custom colour", color: value },
	];
	const chosen = custom ? "custom" : (presets.find((p) => p.color === value)?.id ?? "custom");
	const choose = (id: string) => {
		const preset = presets.find((p) => p.id === id);
		setCustom(!preset);
		if (preset) onChange(preset.color);
	};

	// Arrow keys move between colours (and pick them), like any radio group.
	const onKeyDown = (e: KeyboardEvent) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
		if (step === undefined) return;
		e.preventDefault();
		const i = options.findIndex((o) => o.id === chosen);
		const next = options[(i + step + options.length) % options.length];
		choose(next.id);
		groupRef.current?.querySelector<HTMLButtonElement>(`[data-id="${next.id}"]`)?.focus();
	};

	return (
		<div className="py-4">
			<p className="font-medium">{label}</p>
			<p className="mt-0.5 text-sm text-muted">{description}</p>
			<div
				ref={groupRef}
				role="radiogroup"
				aria-label={label}
				onKeyDown={onKeyDown}
				className="mt-3 flex flex-wrap gap-1.5"
			>
				{options.map((o) => {
					const selected = chosen === o.id;
					return (
						<button
							key={o.id}
							type="button"
							role="radio"
							data-id={o.id}
							aria-checked={selected}
							aria-label={o.label}
							data-tip={o.label}
							tabIndex={selected ? 0 : -1}
							onClick={() => choose(o.id)}
							className={cn(SWATCH, selected ? "border-fg" : "border-transparent")}
						>
							<span
								className="grid size-7 place-items-center rounded-full"
								style={{ background: o.id === "custom" ? RAINBOW : o.color }}
							>
								{o.id === "custom" ? (
									<span className="size-3.5 rounded-full ring-2 ring-black/30" style={{ background: value }} />
								) : null}
								{/* Every preset is light enough for a black tick. */}
								{selected && o.id !== "custom" ? <Check aria-hidden className="size-4 text-[#0a0a0a]" /> : null}
							</span>
						</button>
					);
				})}
			</div>
			{chosen === "custom" ? <CustomColour label={customLabel} value={value} onChange={onChange} /> : null}
		</div>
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
				<ColourChoice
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
				<ColourChoice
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
