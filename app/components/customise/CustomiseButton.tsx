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

/** `md` where it stands beside a Segmented. */
export function CustomiseButton({ page, size = "sm" }: { page: CustomisePage; size?: "sm" | "md" }) {
	const active = useCustomising(page);
	const { pathname } = useLocation();
	return (
		<Button
			variant="outline"
			size={size}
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
