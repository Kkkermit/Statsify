import { describe, expect, it } from "vitest";
import { droppedFiles } from "./droppedFiles";

type Tree = { [name: string]: Tree | string };

/** A folder that gives its entries two at a time, as browsers give a hundred. */
function entry(name: string, contents: Tree | string, parent = ""): FileSystemEntry {
	const fullPath = `${parent}/${name}`;
	if (typeof contents === "string")
		return {
			isDirectory: false,
			name,
			fullPath,
			file: (done: (f: File) => void, failed: (e: Error) => void) =>
				contents === "unreadable" ? failed(new Error("Not found")) : done(new File([contents], name)),
		} as unknown as FileSystemEntry;
	return {
		isDirectory: true,
		name,
		fullPath,
		createReader: () => {
			const left = Object.entries(contents).map(([n, c]) => entry(n, c, fullPath));
			return { readEntries: (done: (some: FileSystemEntry[]) => void) => done(left.splice(0, 2)) };
		},
	} as unknown as FileSystemEntry;
}

const drop = (contents: Tree) =>
	droppedFiles({
		items: Object.entries(contents).map(([name, c]) => ({
			kind: "file",
			webkitGetAsEntry: () => entry(name, c),
			getAsFile: () => new File([typeof c === "string" ? c : ""], name),
		})),
	} as unknown as DataTransfer);

describe("a drop", () => {
	it("gives its files as they are, and those that could be an export's from its folders, with their folders", async () => {
		const files = await drop({
			"notes.txt": "x",
			my_spotify_data: {
				"Spotify Account Data": {
					"Playlist1.json": "{}",
					"Read Me First.pdf": "%PDF",
					"Follow.json": "unreadable",
					"YourLibrary.JSON": "[]",
					more: { "extended.zip": "PK" },
				},
			},
		});
		expect(files.map((f) => f.name)).toEqual([
			"notes.txt",
			"my_spotify_data/Spotify Account Data/Playlist1.json",
			"my_spotify_data/Spotify Account Data/YourLibrary.JSON",
			"my_spotify_data/Spotify Account Data/more/extended.zip",
		]);
		expect(await files[2].text()).toBe("[]");
	});

	it("gives nothing for a folder without any", async () => {
		expect(await drop({ holiday: { "beach.jpg": "x", empty: {} } })).toEqual([]);
	});

	it("stops in folders without end", async () => {
		const deep: Tree = { "a.json": "[]" };
		let inside = deep;
		for (let i = 0; i < 30; i++) inside = inside.d = { "a.json": "[]" };
		const wide = Object.fromEntries(Array.from({ length: 12_000 }, (_, i) => [`${i}.json`, "[]"]));
		expect((await drop({ deep })).length).toBeLessThan(10);
		expect(await drop({ wide })).toHaveLength(10_000);
	});
});
