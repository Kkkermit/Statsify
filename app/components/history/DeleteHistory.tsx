import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useKeptData } from "../../accountData/store";
import { deleteHistory, useImportJob } from "../../history/importJob";
import { toast } from "../../lib/notify";
import { keptParts } from "../accountData/partText";
import { Button } from "../ui/Button";
import { Dialog, DialogActions } from "../ui/Dialog";

/** Deletes the history on this device, once the user has said yes. */
export function DeleteHistory({ onDeleted }: { onDeleted: () => void }) {
	const importing = useImportJob((s) => s.phase !== "idle");
	const keepsExport = keptParts(useKeptData().data).length > 0;
	const [confirming, setConfirming] = useState(false);
	return (
		<>
			<Button
				variant="danger"
				size="sm"
				icon={<Trash2 aria-hidden className="size-4" />}
				onClick={() => setConfirming(true)}
			>
				Delete history
			</Button>
			<Dialog
				open={confirming}
				onClose={() => setConfirming(false)}
				title="Delete your saved history?"
				description={`This removes imported and tracked plays from this device.${keepsExport ? " What you kept from your export stays." : ""} Your Spotify account is not affected, and the last 50 plays it lists are saved again.${importing ? " The import still running is stopped too." : ""}`}
			>
				<DialogActions>
					<Button variant="ghost" onClick={() => setConfirming(false)}>
						Cancel
					</Button>
					<Button
						variant="danger"
						icon={<Trash2 aria-hidden className="size-4" />}
						onClick={() => {
							void deleteHistory().then(
								() => {
									toast("History deleted", { tone: "success" });
									onDeleted();
								},
								(err: unknown) =>
									toast("Couldn't delete your history", {
										tone: "error",
										description: err instanceof Error ? err.message : String(err),
									}),
							);
							setConfirming(false);
						}}
					>
						Delete
					</Button>
				</DialogActions>
			</Dialog>
		</>
	);
}
