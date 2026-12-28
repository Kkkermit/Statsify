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
 * Going to another page ends customise mode, keeping the changes. Mounted in the app shell, which also keeps
 * the Customise button in the start-up file rather than one of its own.
 */
export function CustomiseEndsElsewhere() {
	const { pathname } = useLocation();
	useEffect(() => {
		const { page, path } = useCustomise.getState();
		if (page && path !== pathname) endCustomise();
	}, [pathname]);
	return null;
}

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
