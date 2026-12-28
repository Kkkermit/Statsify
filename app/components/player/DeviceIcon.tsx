import { Car, Gamepad2, Laptop, MonitorSpeaker, Smartphone, Speaker, Tv } from "lucide-react";

export function DeviceIcon({ type, className }: { type: string; className?: string }) {
	const t = type.toLowerCase();
	const Icon = t === "computer" ? Laptop : t === "smartphone" || t === "tablet" ? Smartphone : t === "tv" || t === "castvideo" ? Tv : t === "automobile" ? Car : t === "gameconsole" ? Gamepad2 : t === "speaker" || t === "castaudio" || t === "avr" ? Speaker : MonitorSpeaker;
	return <Icon aria-hidden className={className} />;
}
