import { setupPage } from "./page";

/** A documentation page: the menu beside it is open where there's room for it, and a disclosure where there isn't. */
function setupMenu(): void {
	const menu = document.querySelector<HTMLDetailsElement>("[data-docs-menu]");
	if (!menu) return;
	const wide = matchMedia("(min-width: 64rem)");
	const follow = () => (menu.open = wide.matches);
	follow();
	wide.addEventListener("change", follow);
	// A menu taller than the window scrolls by itself: it starts at the page you're on.
	const here = menu.querySelector<HTMLElement>('[aria-current="page"]')?.parentElement;
	if (here && wide.matches) {
		const past = here.getBoundingClientRect().bottom - menu.getBoundingClientRect().bottom;
		if (past > 0) menu.scrollTop = past + 16;
	}
	// A link to a section of this page leaves the menu over it otherwise.
	menu.addEventListener("click", (event) => {
		if (!wide.matches && (event.target as Element).closest('a[href^="#"]')) menu.open = false;
	});
}

setupPage();
setupMenu();
