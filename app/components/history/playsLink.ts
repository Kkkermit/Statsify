import type { Summary } from "../../analytics/history";
import { toDateInput } from "../../analytics/streams";
import type { Lead } from "../ui/Lead";

/** Streams on the days from one time to another (the day itself, without one): its figures and every play. */
export const playsLink = (from: number, to = from): string =>
	`/streams?range=custom&from=${toDateInput(from)}&to=${toDateInput(to)}`;

/** Where a day's figure leads. */
export const dayLead = (from: number, to = from): Lead => ({ to: playsLink(from, to), hint: "what you played that day" });

/** Where a streak leads: the days it lasted. */
export const streakLead = ({ start, end }: Summary["longestStreak"]): Lead | null =>
	start && end ? { to: playsLink(start, end), hint: "what you played on those days" } : null;
