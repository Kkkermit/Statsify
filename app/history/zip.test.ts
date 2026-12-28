import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { exportedPlay } from "./dataset.testdata";
import { isHistoryFile } from "./parse";
import { readZipEntry, zipEntries } from "./zip";

it("streams files out of a zip one entry at a time", () => {
	const zip = zipSync({
		"Spotify Extended Streaming History/Streaming_History_Audio_2024.json": strToU8(JSON.stringify([exportedPlay("2024-01-01T10:00:00Z", "A", "B", 1000)])),
		"Spotify Extended Streaming History/ReadMeFirst.pdf": strToU8("pdf"),
	});
	const names = zipEntries(zip)
		.filter((e) => isHistoryFile(e.name))
		.map((e) => e.name);
	expect(names).toEqual(["Spotify Extended Streaming History/Streaming_History_Audio_2024.json"]);
	const text = new TextDecoder().decode(readZipEntry(zip, names[0]));
	expect(JSON.parse(text)).toHaveLength(1);
});
