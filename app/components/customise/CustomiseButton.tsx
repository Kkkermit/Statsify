import { useEffect } from "react";
import { useLocation } from "react-router";
import { Button } from "../ui/Button";
import {
	endCustomise,
	loadCustomise,
	startCustomise,
	useCustomise,
	useCustomising,
	type CustomisePage,
} from "./customiseStore";

const prefetch = () => void loadCustomise().catch(() => undefined);

/**
 * In the app shell, which sees every page change: going to another page ends customise mode,
 * keeping the changes. (Being in the shell also keeps the Customise button with the code every
 * page starts with, rather than in a file of its own that the first page would wait for.)
 */
export function CustomiseEndsElsewhere() {
	const { pathname } = useLocation();
	useEffect(() => {
		const { page, path } = useCustomise.getState();
		if (page && path !== pathname) endCustomise();
	}, [pathname]);
	return null;
}

/** "Customise" in a page's header: lays the page out (pressed while it does; pressed again, done). */
export function CustomiseButton({ page }: { page: CustomisePage }) {
	const active = useCustomising(page);
	const { pathname } = useLocation();
	return (
		<Button
			variant="outline"
			size="sm"
			aria-pressed={active}
			data-customise={page}
			onPointerEnter={prefetch}
			onFocus={prefetch}
			onClick={() => (active ? endCustomise() : startCustomise(page, pathname))}
		>
			Customise
		</Button>
	);
}
