import { useMediaQuery } from "../../lib/hooks";
import { ACCENT_PRESETS, accentColor, accentTokens } from "../../settings/accent";
import { resolveTheme } from "../../settings/apply";
import { useColors } from "../../settings/colors";
import { useSettings } from "../../settings/store";
import { ColourPicker } from "./ColourPicker";

/** The accent colour, saying so when the theme shows it lighter or darker than chosen. */
export function AccentPicker() {
	const accent = useSettings((s) => s.accent);
	const custom = useSettings((s) => s.accentColor);
	const themeId = useSettings((s) => s.theme);
	const set = useSettings((s) => s.set);
	const fromAlbum = useColors((c) => c.accentFrom === "album");
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const theme = resolveTheme(themeId, prefersLight);
	const chosen = accentColor(accent, custom);
	const shown = accentTokens(chosen, theme)["--accent"];

	return (
		<ColourPicker
			label="Accent colour"
			customLabel="Custom accent colour"
			description={
				fromAlbum && theme !== "contrast"
					? "Yours, for when nothing is playing or a cover has no colour: the album's colours lead (Accent from, below)."
					: "Buttons, highlights, charts and heatmaps. Pick one, or make your own."
			}
			presets={ACCENT_PRESETS}
			chosen={accent}
			custom={custom}
			onChoose={(id) => set("accent", id)}
			onCustom={(hex) => set("accentColor", hex)}
		>
			{shown !== chosen && theme !== "contrast" ? (
				<p className="mt-2 flex items-center gap-2 text-xs text-muted">
					<span aria-hidden className="size-3 rounded-full" style={{ background: shown }} />
					Shown a little {theme === "light" ? "darker" : "lighter"} on this theme so it stays easy to see.
				</p>
			) : null}
		</ColourPicker>
	);
}
