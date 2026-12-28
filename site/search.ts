/** What people type into the home page's search, and what it looks through, made alike. */

/**
 * Without case, accents, apostrophes (straight or curly) and other marks, except dots inside a word
 * (`127.0.0.1`). A hyphenated word is there both ways: "sign-in" as `sign in signin`.
 */
export function searchable(text: string): string {
	return (
		text
			.normalize("NFKD")
			.toLowerCase()
			.replace(/[\u0300-\u036f'’‘]/g, "")
			// From a word's start only, or a long word would be read again from each of its letters.
			.replace(
				/(?<![\p{L}\p{N}])[\p{L}\p{N}]+(?:[-‐‑][\p{L}\p{N}]+)+/gu,
				(word) => `${word} ${word.replace(/[-‐‑]/g, "")}`,
			)
			.replace(/[^\p{L}\p{N}.]+|\.(?![\p{L}\p{N}])/gu, " ")
			.trim()
	);
}

/** Words that say nothing about the subject: "How do I…?", "What's the…?" */
const SMALL = new Set(
	(
		"a am an and are be can cant could did do does doesnt dont for from get has have how hows i im in is isnt it its " +
		"me my no not of on or should so that thats the there theres this to use was what whats when where wheres which " +
		"who whos why will with wont would you your"
	).split(" "),
);

/** The documents are in British English, and call it signing in. */
const SAME_AS: Record<string, string> = {
	color: "colour",
	colors: "colours",
	customize: "customise",
	login: "signin",
	logout: "signed out",
};

/** The words to look for in `searchable` text: those of the question that matter, or all of them if none does. */
export function wordsOf(query: string): string[] {
	// A hyphenated word is found by its parts.
	const words = searchable(query.replace(/[-‐‑]/g, " ")).split(" ").filter(Boolean);
	const telling = words.filter((w) => !SMALL.has(w));
	return (telling.length ? telling : words).flatMap((w) => (Object.hasOwn(SAME_AS, w) ? SAME_AS[w].split(" ") : w));
}
