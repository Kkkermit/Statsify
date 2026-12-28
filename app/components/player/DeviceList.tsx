import { Check } from "lucide-react";
import { cn } from "../../lib/cn";
import type { Device } from "../../spotify/types";
import { DeviceIcon } from "./DeviceIcon";

/** By Spotify's codes, in lower case. */
const DEVICE_KINDS = new Map([
	["computer", "Computer"],
	["smartphone", "Phone"],
	["tablet", "Tablet"],
	["speaker", "Speaker"],
	["tv", "TV"],
	["avr", "AV receiver"],
	["stb", "Set-top box"],
	["audiodongle", "Audio adapter"],
	["gameconsole", "Game console"],
	["castvideo", "Chromecast"],
	["castaudio", "Chromecast audio"],
	["automobile", "Car"],
	["smartwatch", "Watch"],
]);

const deviceKind = (type: string) => DEVICE_KINDS.get(type.toLowerCase()) ?? "Device";

export function DeviceList({ devices, onPick }: { devices: Device[]; onPick: (d: Device) => void }) {
	return (
		<ul className="space-y-1">
			{devices.map((d) => (
				<li key={d.id ?? d.name}>
					<button
						type="button"
						disabled={!d.id || d.isRestricted}
						onClick={() => onPick(d)}
						aria-current={d.isActive ? "true" : undefined}
						className={cn(
							"flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-surface-2 disabled:opacity-50",
							d.isActive && "bg-surface-2",
						)}
					>
						<DeviceIcon type={d.type} className={cn("size-5", d.isActive ? "text-accent-text" : "text-muted")} />
						<span className="min-w-0 flex-1">
							<span className={cn("block truncate font-semibold", d.isActive && "text-accent-text")}>{d.name}</span>
							<span className="block text-xs text-muted">
								{d.isActive ? "Playing here" : d.isRestricted || !d.id ? `${deviceKind(d.type)} · can't be controlled from here` : deviceKind(d.type)}
							</span>
						</span>
						{d.isActive ? <Check aria-hidden className="size-4 text-accent-text" /> : null}
					</button>
				</li>
			))}
		</ul>
	);
}
