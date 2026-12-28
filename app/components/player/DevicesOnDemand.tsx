import { useClosesOnMove } from "../../lib/hooks";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { dialogs } from "../../routes";

/** `onOpen` is for "Try again", when the picker's code can't be fetched. */
export function DevicesOnDemand({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
	useClosesOnMove(open, onClose);
	const code = useOnDemand(dialogs.devices, open, () => {
		onClose();
		couldNotOpen("the devices", onOpen);
	});
	return code ? <code.DevicesDialog open={open} onClose={onClose} /> : null;
}
