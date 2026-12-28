import "./styles.css";

/** What every page of the website does: the header and its menu, copy buttons, and a few helpers. */

export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className = "",
	...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	node.append(...children);
	return node;
}

export function link(text: string, href: string, className = ""): HTMLAnchorElement {
	const a = el("a", className, text);
	a.href = href;
	return a;
}

export function icon(name: string, className = "icon"): SVGSVGElement {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("class", className);
	svg.setAttribute("aria-hidden", "true");
	const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
	use.setAttribute("href", `#i-${name}`);
	svg.append(use);
	return svg;
}

const announcer = document.querySelector<HTMLElement>("[data-announcer]");
export function announce(message: string): void {
	if (!announcer) return;
	// Emptied first, so the same message twice is read out twice.
	announcer.textContent = "";
	setTimeout(() => (announcer.textContent = message), 50);
}

/* Header and menu */

function setupHeader(): void {
	const header = document.querySelector<HTMLElement>("[data-header]");
	const button = document.querySelector<HTMLButtonElement>("[data-menu-button]");
	const nav = document.querySelector<HTMLElement>("[data-nav]");
	if (!header || !button || !nav) return;

	const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
	onScroll();
	window.addEventListener("scroll", onScroll, { passive: true });

	const isOpen = () => header.classList.contains("is-open");
	const setOpen = (open: boolean, returnFocus = false) => {
		header.classList.toggle("is-open", open);
		button.setAttribute("aria-expanded", String(open));
		if (!open && returnFocus) button.focus();
	};
	button.addEventListener("click", () => setOpen(!isOpen()));
	nav.addEventListener("click", (event) => {
		if ((event.target as Element).closest("a")) setOpen(false);
	});
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && isOpen()) setOpen(false, true);
	});
	document.addEventListener("click", (event) => {
		if (isOpen() && !header.contains(event.target as Node)) setOpen(false);
	});
	// Tabbing out of the menu closes it, so it never covers what comes next.
	header.addEventListener("focusout", (event) => {
		if (isOpen() && !header.contains(event.relatedTarget as Node | null)) setOpen(false);
	});
	matchMedia("(min-width: 64rem)").addEventListener("change", () => setOpen(false));

	// The section being read is marked in the navigation.
	const links = new Map([...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].map((a) => [a.hash.slice(1), a]));
	const visible = new Set<string>();
	const spy = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) visible.add(entry.target.id);
				else visible.delete(entry.target.id);
			}
			const current = [...links.keys()].find((id) => visible.has(id));
			for (const [id, a] of links) {
				if (id === current) a.setAttribute("aria-current", "location");
				else a.removeAttribute("aria-current");
			}
		},
		{ rootMargin: "-35% 0px -60% 0px" },
	);
	for (const id of links.keys()) {
		const section = document.getElementById(id);
		if (section) spy.observe(section);
	}
}

/* Copy buttons */

function setupCopy(): void {
	if (!navigator.clipboard) return;
	for (const block of document.querySelectorAll<HTMLElement>(".code")) {
		const text = block.querySelector("code")?.textContent ?? "";
		const name = text.startsWith("http") ? "Copy address" : "Copy command";
		const label = el("span", "", "Copy");
		const button = el("button", "copy", icon("copy"), label);
		button.type = "button";
		button.setAttribute("aria-label", name);
		const show = (done: boolean) => {
			button.classList.toggle("is-done", done);
			button.replaceChildren(icon(done ? "check" : "copy"), label);
			label.textContent = done ? "Copied" : "Copy";
			button.setAttribute("aria-label", done ? "Copied" : name);
		};
		let timer = 0;
		button.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(text);
			} catch {
				announce("Couldn't copy. Select the text and copy it yourself.");
				return;
			}
			show(true);
			announce("Copied");
			clearTimeout(timer);
			timer = window.setTimeout(() => show(false), 2000);
		});
		block.append(button);
	}
}

export function setupPage(): void {
	setupHeader();
	setupCopy();
}
