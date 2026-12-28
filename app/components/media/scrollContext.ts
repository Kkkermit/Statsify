import { createContext, type RefObject } from "react";

/** `<main>`: the window itself never scrolls. */
export const ScrollContext = createContext<RefObject<HTMLElement | null> | null>(null);
