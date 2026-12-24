import { useClosesOnMove } from "../../lib/hooks";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { dialogs } from "../../routes";

/**
 * The device picker (DevicesDialog), its code fetched the first time it opens, or once the app is
 * idle: nothing on the first screen needs it. `onOpen` opens it again from the "Couldn't open" toast.
 */
export function DevicesOnDemand({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
	useClosesOnMove(open, onClose);
	const code = useOnDemand(dialogs.devices, open, () => {
		onClose();
		couldNotOpen("the devices", onOpen);
	});
	return code ? <code.DevicesDialog open={open} onClose={onClose} /> : null;
}
