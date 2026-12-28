import { create } from "zustand";

/** The new version on offer. Apart from the rest of the updates code, because the top bar is there from the start. */
export const useUpdateOffer = create<{ version: string | null }>(() => ({ version: null }));
