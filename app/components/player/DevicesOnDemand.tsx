import { useClosesOnMove } from "../../lib/hooks";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { dialogs } from "../../routes";

/** The device picker, its code fetched when it first opens or the app is idle. `onOpen` is for "Try again". */
export function DevicesOnDemand({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
	useClosesOnMove(open, onClose);
	const code = useOnDemand(dialogs.devices, open, () => {
		onClose();
		couldNotOpen("the devices", onOpen);
	});
	return code ? <code.DevicesDialog open={open} onClose={onClose} /> : null;
}
