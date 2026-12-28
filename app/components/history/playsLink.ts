import type { Summary } from "../../analytics/history";
import { toDateInput } from "../../analytics/streams";
import type { Lead } from "../ui/Lead";

/** Streams on the days from one time to another, or on the one day. */
export const playsLink = (from: number, to = from): string =>
	`/streams?range=custom&from=${toDateInput(from)}&to=${toDateInput(to)}`;

export const dayLead = (from: number, to = from): Lead => ({ to: playsLink(from, to), hint: "what you played that day" });

export const streakLead = ({ start, end }: Summary["longestStreak"]): Lead | null =>
	start && end ? { to: playsLink(start, end), hint: "what you played on those days" } : null;
