import releases from "virtual:releases";
import { el, icon, link, setupPage } from "./page";
import type { SearchEntry } from "./pages";
import {
	checksumsUrl,
	codeSpans,
	compareUrl,
	detectSystem,
	downloadsFor,
	formatDate,
	latestRelease,
	pullUrl,
	releaseUrl,
	REPOSITORY,
	type Download,
	type Platform,
	type Release,
	type System,
} from "./releases";
import { searchable, wordsOf } from "./search";

const SYSTEM_NAMES: Record<Platform, string> = { windows: "Windows", macos: "macOS", linux: "Linux", web: "the web" };

function currentSystem(): System {
	const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
	return detectSystem(navigator.userAgent, nav.userAgentData?.platform ?? navigator.platform, navigator.maxTouchPoints);
}

/* Downloads */

function fileRow(download: Download, platform: Platform, primary: boolean): HTMLLIElement {
	const type = download.file.slice(download.file.lastIndexOf("."));
	const name = el("span", "", el("strong", "", download.label));
	// "AppImage" already says what it is.
	if (!download.label.toLowerCase().includes(type.slice(1).toLowerCase())) name.append(el("span", "file-ext", type));
	const button = link(
		"Download",
		download.url,
		`button button-small ${primary ? "button-primary" : "button-secondary"}`,
	);
	button.setAttribute("aria-label", `Download ${download.label} for ${SYSTEM_NAMES[platform]} (${type})`);
	return el("li", "file", el("span", "file-name", name, el("span", "file-detail", download.detail)), button);
}

function showDownloads(release: Release | undefined, system: System): void {
	document.querySelector(`[data-platform="${system}"] .your-system`)?.removeAttribute("hidden");
	if (system === "mobile") document.querySelector("[data-mobile-note]")?.removeAttribute("hidden");
	if (!release) return;

	const { version } = release;
	const files = downloadsFor(release);
	for (const box of document.querySelectorAll<HTMLElement>("[data-files]")) {
		const platform = box.dataset.files as Platform;
		box.replaceChildren(...files[platform].map((d, i) => fileRow(d, platform, i === 0 && platform === system)));
	}
	document
		.querySelector("[data-release-summary]")
		?.replaceChildren(
			`Version ${version}, released ${formatDate(release.date)}. Older versions are on `,
			link("GitHub Releases", `${REPOSITORY}/releases`),
			".",
		);
	document.querySelector<HTMLAnchorElement>("[data-checksums]")?.setAttribute("href", checksumsUrl(version));

	const hero = document.querySelector<HTMLAnchorElement>("[data-hero-download]");
	const meta = document.querySelector("[data-hero-meta]");
	if (!hero || !meta) return;
	if (system === "windows" || system === "macos") {
		hero.href = files[system][0].url;
		hero.textContent = `Download for ${SYSTEM_NAMES[system]}`;
		meta.textContent =
			system === "windows"
				? `Version ${version} for Windows 10 and 11`
				: `Version ${version} for Apple silicon and Intel Macs`;
	} else if (system === "linux") {
		// Two formats, so the button leads to the choice rather than to a file.
		hero.textContent = "Download for Linux";
		meta.textContent = `Version ${version}, as a Debian package or an AppImage`;
	} else {
		meta.textContent = `Version ${version}, free for Windows, macOS and Linux`;
	}
}

/* Changelog */

function releaseCard(release: Release, open: boolean, latest: boolean): HTMLDetailsElement {
	const count = release.groups.reduce((sum, g) => sum + g.changes.length, 0);
	const title = el("span", "release-title", el("h3", "", release.version));
	if (latest) title.append(el("span", "tag", "Latest"));
	if (release.prerelease) title.append(el("span", "tag", "Pre-release"));
	const date = el("time", "release-date", formatDate(release.date));
	date.dateTime = release.date;
	const summary = el(
		"summary",
		"",
		title,
		date,
		el("span", "release-count", count ? `${count} ${count === 1 ? "change" : "changes"}` : ""),
		icon("chevron", "icon chevron"),
	);

	const body = el("div", "release-body");
	for (const group of release.groups) {
		const list = el("ul", "changes");
		for (const change of group.changes) {
			const item = el("li", "", ...codeSpans(change.text).map((p) => (p.code ? el("code", "", p.text) : p.text)));
			if (change.pr) {
				const pr = link(`#${change.pr}`, pullUrl(change.pr), "pr");
				pr.setAttribute("aria-label", `Pull request ${change.pr}`);
				item.append(" ", pr);
			}
			list.append(item);
		}
		body.append(el("h4", "change-group", group.title), list);
	}
	if (!release.previous) body.append(el("p", "placeholder", "The first release"));

	const links = el("p", "release-links", link("Downloads and full notes", releaseUrl(release.version)));
	if (release.previous) links.append(link("Every commit", compareUrl(release.previous, release.version)));
	body.append(links);

	const card = el("details", "release", summary, body);
	card.open = open;
	return card;
}

function showChangelog(): void {
	if (!releases.length) return;
	const latest = latestRelease(releases);
	document
		.querySelector("[data-changelog]")
		?.replaceChildren(...releases.map((r, i) => releaseCard(r, i === 0, r === latest)));
}

/* Install tabs */

function setupTabs(system: System): void {
	for (const root of document.querySelectorAll<HTMLElement>("[data-tabs]")) {
		const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		const select = (tab: HTMLButtonElement, focus: boolean) => {
			for (const other of tabs) {
				const selected = other === tab;
				other.setAttribute("aria-selected", String(selected));
				other.tabIndex = selected ? 0 : -1;
				const panel = document.getElementById(other.getAttribute("aria-controls") ?? "");
				if (panel) panel.hidden = !selected;
			}
			if (focus) tab.focus();
		};
		const keys: Record<string, (i: number) => number> = {
			ArrowRight: (i) => (i + 1) % tabs.length,
			ArrowLeft: (i) => (i - 1 + tabs.length) % tabs.length,
			Home: () => 0,
			End: () => tabs.length - 1,
		};
		root.addEventListener("click", (event) => {
			const tab = (event.target as Element).closest<HTMLButtonElement>('[role="tab"]');
			if (tab) select(tab, false);
		});
		root.addEventListener("keydown", (event) => {
			const index = tabs.indexOf(event.target as HTMLButtonElement);
			const move = keys[event.key];
			if (index < 0 || !move) return;
			event.preventDefault();
			select(tabs[move(index)], true);
		});
		select(tabs.find((t) => t.dataset.system === system) ?? tabs[0], false);
	}
}

/* Search through troubleshooting, the FAQ and the documentation */

/** How many sections of the documentation a search lists. */
const MOST_SECTIONS = 8;

/** The sections with every word, those whose title or page has them first. */
function searchDocs(entries: SearchEntry[], words: string[]): SearchEntry[] {
	const has = (text: string) => words.every((w) => searchable(text).includes(w));
	const rank = (e: SearchEntry) => (has(e.title) ? 0 : has(`${e.page} ${e.title}`) ? 1 : 2);
	return entries
		.filter((e) => has(`${e.page} ${e.title} ${e.text}`))
		.map((entry) => ({ entry, rank: rank(entry) }))
		.sort((a, b) => a.rank - b.rank)
		.map(({ entry }) => entry);
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function setupSearch(): void {
	const box = document.querySelector<HTMLElement>("[data-search]");
	const input = document.querySelector<HTMLInputElement>("[data-search-input]");
	const status = document.querySelector<HTMLElement>("[data-search-status]");
	const empty = document.querySelector<HTMLElement>("[data-search-empty]");
	const pages = document.querySelector<HTMLElement>("[data-search-pages]");
	const list = pages?.querySelector("ul");
	if (!box || !input || !status || !empty || !pages || !list) return;
	box.hidden = false;

	// The documentation's text is fetched the first time someone searches. Without it (offline, say)
	// the answers on this page are still found.
	let entries: SearchEntry[] = [];
	let asked = false;
	const loadDocs = async () => {
		if (asked) return;
		asked = true;
		try {
			entries = (await import("virtual:docs-search")).default;
			run();
		} catch {
			asked = false;
		}
	};
	input.addEventListener("focus", () => void loadDocs());

	const items = [...document.querySelectorAll<HTMLDetailsElement>("#troubleshooting .qa, #faq .qa")].map((item) => ({
		item,
		text: searchable(item.textContent ?? ""),
	}));
	const groups = [...document.querySelectorAll<HTMLElement>("[data-qa-group]")];
	const opened = new Set<HTMLDetailsElement>();

	const run = () => {
		const words = wordsOf(input.value);
		const matches = items.filter(({ item, text }) => {
			item.hidden = !words.every((w) => text.includes(w));
			return !item.hidden;
		});
		for (const group of groups) group.hidden = !group.querySelector(".qa:not([hidden])");
		for (const item of opened) item.open = false;
		opened.clear();
		const found = words.length ? searchDocs(entries, words) : [];
		pages.hidden = !found.length;
		list.replaceChildren(
			...found.slice(0, MOST_SECTIONS).map((e) => {
				const item = el("li", "", link(e.title, e.href));
				if (e.page !== e.title) item.append(" ", el("span", "search-page", e.page));
				return item;
			}),
		);
		const rest = found.length - MOST_SECTIONS;
		if (rest > 0) list.append(el("li", "", `And ${rest} more. Another word narrows it down.`));
		empty.hidden = !words.length || matches.length + found.length > 0;
		const says = found.length ? [`${count(found.length, "section", "sections")} in the documentation`] : [];
		if (matches.length || !found.length) says.unshift(count(matches.length, "answer", "answers"));
		status.textContent = words.length ? says.join(", ") : "";
		// A few matches open by themselves, so the answer is right there.
		if (words.length && matches.length <= 3) {
			for (const { item } of matches) {
				if (item.open) continue;
				item.open = true;
				opened.add(item);
			}
		}
	};
	let timer = 0;
	input.addEventListener("input", () => {
		void loadDocs();
		clearTimeout(timer);
		timer = window.setTimeout(run, 120);
	});
	// A topic the search has hidden can't be scrolled to: choosing one ends the search.
	box.parentElement?.querySelector(".toc")?.addEventListener("click", (event) => {
		if (!input.value || !(event.target as Element).closest("a")) return;
		clearTimeout(timer);
		input.value = "";
		run();
	});
}

/* Buy me a coffee, in the corner while the hero, the support box and the footer are out of view */

function setupCoffee(): void {
	const coffee = document.querySelector<HTMLElement>("[data-coffee]");
	const blockers = [".hero", "[data-support]", ".site-footer"].flatMap((s) => [...document.querySelectorAll(s)]);
	if (!coffee || !blockers.length) return;
	const inView = new Set<Element>();
	const observer = new IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (entry.isIntersecting) inView.add(entry.target);
			else inView.delete(entry.target);
		}
		coffee.classList.toggle("is-shown", inView.size === 0);
	});
	blockers.forEach((b) => observer.observe(b));
}

const system = currentSystem();
setupPage();
setupTabs(system);
setupSearch();
setupCoffee();
showDownloads(latestRelease(releases), system);
showChangelog();
