import type { ComponentProps } from "react";
import { usePressed } from "../../player/usePressed";
import { Button } from "../ui/Button";
import { PressIcon } from "./PressIcon";

/** A `Button` that plays something: its icon turns until Spotify says which song that started. */
export function PlayButton({
	icon,
	onPlay,
	...rest
}: Omit<ComponentProps<typeof Button>, "onClick"> & { onPlay: () => void }) {
	const [pressed, press] = usePressed();
	const working = pressed !== null;
	return (
		<Button
			{...rest}
			aria-busy={working || undefined}
			icon={<PressIcon working={working}>{icon}</PressIcon>}
			onClick={() => press("", onPlay)}
		/>
	);
}
