import { createElement } from "react";
import { ReleasesBadge } from "./ReleasesBadge";

/** The New releases nav entry's badge (`NavItem.badge`). */
export const releasesBadge = ({ compact }: { compact: boolean }) => createElement(ReleasesBadge, { compact });
