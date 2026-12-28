/**
 * Splits the end-to-end tests between CI's parallel jobs.
 *
 *   node e2e/shard.ts 2 4 shard.txt && npx playwright test --test-list shard.txt
 *
 * writes the second of four lists to shard.txt and runs it. The tests are dealt out in turn, so every
 * job gets its share of the slow specs; Playwright's own `--shard` cuts them into consecutive runs.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

interface JsonSuite {
	title: string;
	file: string;
	specs?: { title: string; tests: { projectName: string }[] }[];
	suites?: JsonSuite[];
}

const [shard, total] = process.argv.slice(2, 4).map(Number);
const out = process.argv[4];
if (!Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total || !out) {
	console.error("Usage: node e2e/shard.ts <shard> <total> <output file>, e.g. 2 4 shard.txt");
	process.exit(2);
}

function listTests(...args: string[]): JsonSuite[] {
	const json = execFileSync("npx", ["playwright", "test", "--list", "--reporter=json", ...args], {
		encoding: "utf8",
		maxBuffer: 256 * 1024 * 1024,
	});
	return (JSON.parse(json) as { suites: JsonSuite[] }).suites;
}

/** One line per test, in the --test-list format: "[project] › file › describe › title". */
function lines(suites: JsonSuite[]): string[] {
	const found: string[] = [];
	const walk = (suite: JsonSuite, titles: string[]) => {
		for (const spec of suite.specs ?? [])
			for (const test of spec.tests)
				found.push([`[${test.projectName}]`, suite.file, ...titles, spec.title].join(" › "));
		for (const child of suite.suites ?? []) walk(child, [...titles, child.title]);
	};
	// The top-level suites are the files.
	for (const file of suites) walk(file, []);
	return found;
}

const mine = lines(listTests()).filter((_, i) => i % total === shard - 1);
writeFileSync(out, `${mine.join("\n")}\n`);
// Playwright drops a line it doesn't recognise without a word, and takes an empty list as passed.
const picked = new Set(lines(listTests("--test-list", out)));
if (mine.length === 0 || picked.size !== mine.length) {
	console.error(`Shard ${shard}/${total}: wrote ${mine.length} tests, but Playwright picks ${picked.size} of them.`);
	// The list's separator inside a title makes a test impossible to pick.
	for (const line of mine.filter((l) => !picked.has(l))) console.error(`  not picked: ${line}`);
	process.exit(1);
}
console.log(`Shard ${shard}/${total}: ${mine.length} tests in ${out}.`);
