import { afterEach, expect, it } from "vitest";
import { useHistory } from "../../history/store";
import { infoText, stateInfo } from "./systemInfo";

const before = useHistory.getState();
afterEach(() => useHistory.setState(before));

it.each([
	["C:\\Users\\Sam Smith\\AppData\\Roaming\\com.kkkermit.spotifystats\\history.db", "~\\AppData"],
	["/Users/samsmith/Library/Application Support/history.db", "~/Library"],
])("hides whose home folder a database that can't be opened is in: %s", (path, shown) => {
	useHistory.setState({ storageError: `Couldn't open the history database: unable to open database file: ${path}` });
	const text = infoText(stateInfo());
	expect(text).toContain("couldn't be opened: Couldn't open the history database");
	expect(text).toContain(shown);
	expect(text).not.toMatch(/sam ?smith/i);
});
