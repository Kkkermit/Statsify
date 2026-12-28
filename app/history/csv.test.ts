import { describe, expect, it, vi } from "vitest";
import { downloadCsv, toCsv } from "./csv";
import { emptyDataset } from "./dataset";
import { DatasetBuilder } from "./datasetBuilder";
import { ingestRecords } from "./parse";

const NAMES = ['Comma, then "quotes"', "Line\nbreak", '=HYPERLINK("http://x","y")', "-Minus", "Beyoncé", "🔥 米津玄師"];

function history(names = NAMES) {
	const b = new DatasetBuilder(emptyDataset("me"));
	ingestRecords(
		"Streaming_History_Audio_2024.json",
		names.map((name, i) => ({
			ts: `2024-01-01T10:${String(i).padStart(2, "0")}:00Z`,
			ms_played: 200_000,
			master_metadata_track_name: name,
			master_metadata_album_artist_name: `Artist, ${i}`,
			master_metadata_album_album_name: "LP",
			platform: "Windows 10",
			conn_country: "GB",
		})),
		b,
	);
	return b.finish();
}

/** The fields of a CSV text, read as a spreadsheet does (RFC 4180). */
function read(csv: string): string[][] {
	const rows: string[][] = [[""]];
	let quoted = false;
	for (let i = 0; i < csv.length; i++) {
		const c = csv[i];
		const row = rows[rows.length - 1];
		if (c === '"' && quoted && csv[i + 1] === '"') row[row.length - 1] += csv[++i];
		else if (c === '"') quoted = !quoted;
		else if (quoted) row[row.length - 1] += c;
		else if (c === ",") row.push("");
		else if (c === "\n") rows.push([""]);
		else row[row.length - 1] += c;
	}
	return rows;
}

describe("exporting plays as CSV", () => {
	it("keeps commas, quotes, line breaks and emoji in their field, and formulas as text", () => {
		const [header, ...rows] = read(toCsv(history()));
		expect(header).toHaveLength(10);
		expect(rows.map((r) => r.length)).toEqual(NAMES.map(() => 10));
		expect(rows.map((r) => r[1])).toEqual([NAMES[0], NAMES[1], `'${NAMES[2]}`, "'-Minus", "Beyoncé", "🔥 米津玄師"]);
		expect(rows[3].slice(2)).toEqual(["Artist, 3", "LP", "200000", "", "0", "0", "Windows", "GB"]);
	});

	it("leaves no formula live, however a spreadsheet splits the file into cells", () => {
		const formulas = ["=1+1", "+1", "-1", "@SUM(1)", "＝1+1"];
		const before = ["", "a;", "a; ", "a\t", "a\n", "a\r\n", "a\n\n", "a\n \t", "a|", 'a";', 'a;"', "a,"];
		const names = before.flatMap((b) => formulas.map((f) => `${b}${f};z`));
		const csv = toCsv(history(names));
		expect(csv.split("\n").length).toBeGreaterThan(names.length);
		// Where the list separator isn't a comma, as in much of Europe, quotes inside a cell protect nothing.
		for (const separator of [/[;\r\n]/, /[\t\r\n]/, /[|\r\n]/])
			expect(csv.split(separator).filter((cell) => /^[\s"]*[=+\-@＝＋－＠]/.test(cell))).toEqual([]);
		expect(read(csv).filter((row) => /^\s*[=+\-@＝＋－＠]/.test(row[1]))).toEqual([]);
	});

	it("leaves ordinary punctuation in names as it is", () => {
		const names = ["Up - Down", "Bang; bang", "a=b", "C+C", "me@home", "Low|High"];
		expect(read(toCsv(history(names))).slice(1).map((r) => r[1])).toEqual(names);
	});

	it("starts with a byte order mark, so Excel reads accents as UTF-8", async () => {
		let saved: Blob | undefined;
		vi.stubGlobal(
			"URL",
			Object.assign(URL, { createObjectURL: (b: Blob) => ((saved = b), "blob:csv"), revokeObjectURL: () => undefined }),
		);
		vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
		downloadCsv("history.csv", toCsv(history()));
		const bytes = new Uint8Array(await saved!.arrayBuffer());
		expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(new TextDecoder().decode(bytes)).toContain("Beyoncé");
		vi.unstubAllGlobals();
	});
});
