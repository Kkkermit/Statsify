import { setupPage } from "./page";

/** A documentation page: the menu beside it is open where there's room for it, and a disclosure where there isn't. */
function setupMenu(): void {
	const menu = document.querySelector<HTMLDetailsElement>("[data-docs-menu]");
	if (!menu) return;
	const wide = matchMedia("(min-width: 64rem)");
	const follow = () => (menu.open = wide.matches);
	follow();
	wide.addEventListener("change", follow);
	// A link to a section of this page leaves the menu over it otherwise.
	menu.addEventListener("click", (event) => {
		if (!wide.matches && (event.target as Element).closest('a[href^="#"]')) menu.open = false;
	});
}

setupPage();
setupMenu();
