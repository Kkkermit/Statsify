/**
 * What makes a value safe and small enough for the developer log. Exports of the log get shared,
 * so secrets (tokens, authorisation codes, OAuth state, PKCE verifiers, Authorization headers) are
 * masked in messages, URLs and data alike, as fields or inside free text.
 */

const MAX_DATA_CHARS = 8_000;
/** Text past this point is never shown, so it isn't scanned for secrets either. */
const MAX_SCAN_CHARS = 100_000;
const MASK = "•••";

interface Limits {
	string: number;
	items: number;
	depth: number;
}
/** Tried in order until the data fits, so a big response keeps its shape with less in it. */
const LEVELS: Limits[] = [
	{ string: 600, items: 25, depth: 6 },
	{ string: 200, items: 8, depth: 5 },
	{ string: 80, items: 3, depth: 4 },
];

/**
 * Names of fields and parameters that hold secrets, snake_case or camelCase. `expectedState` is
 * the OAuth state handed to the desktop sign-in listener.
 */
const SECRET_KEY =
	/^(?:(?:access|refresh|id)_?token|token|code|(?:code_?)?verifier|client_?secret|authorization|password|(?:expected_?)?state|cookie|set-cookie)$/i;

/** Mask secrets inside free text. The patterns are linear, so crafted text can't stall them. */
export function redactText(text: string): string {
	return text
		.replace(/\bBearer\s+[^\s"',;]+/gi, `Bearer ${MASK}`)
		.replace(/(^|[?&#])([\w-]+)=[^&#\s"'<>]*/g, (match, sep: string, key: string) => (SECRET_KEY.test(key) ? `${sep}${key}=${MASK}` : match))
		// The closing quote is missing from an answer that was cut off.
		.replace(/"([\w-]+)"(\s*:\s*)"(?:[^"\\]|\\.)*(?:"|\\?$)/g, (match, key: string, colon: string) => (SECRET_KEY.test(key) ? `"${key}"${colon}"${MASK}"` : match));
}

export const redactHead = (text: string) => redactText(text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text);

/** Mask secrets in a URL (or in the whole text, if it doesn't parse) and keep it short. */
export function redactUrl(url: string): string {
	let out = url;
	try {
		const u = new URL(url, "http://local.invalid");
		for (const key of new Set(u.searchParams.keys())) if (SECRET_KEY.test(key)) u.searchParams.set(key, MASK);
		out = u.origin === "http://local.invalid" ? `${u.pathname}${u.search}` : u.toString();
	} catch {
		// Not a URL after all: masked as plain text below.
	}
	// Also covers fragments (#access_token=…) and turns the percent-encoded mask back into dots.
	out = redactHead(out);
	return out.length > 500 ? `${out.slice(0, 500)}…` : out;
}

/** A file path with the user's home folder, which carries their account name, shown as `~`. */
export function withoutHome(path: string): string {
	return path.replace(/^(?:\/home\/|\/Users\/|[a-z]:[\\/]Users[\\/])[^/\\]+/i, "~");
}

/** Null, undefined and booleans reveal nothing, so fields like `authorization: undefined` stay readable. */
const isSecretField = (key: string, value: unknown) => SECRET_KEY.test(key) && value != null && typeof value !== "boolean";

/**
 * A copy with secrets masked, strings and lists shortened, binary data summarised and depth
 * limited. `ancestors` holds the objects above this one, so a loop is cut while a value that
 * merely appears twice is copied both times.
 */
export function sanitize(value: unknown, depth = 0, ancestors = new WeakSet<object>(), limits: Limits = LEVELS[0]): unknown {
	if (value == null || typeof value === "number" || typeof value === "boolean") return value;
	if (typeof value === "string") {
		const text = redactHead(value);
		return text.length > limits.string ? `${text.slice(0, limits.string)}… (${value.length} chars)` : text;
	}
	if (typeof value === "bigint") return String(value);
	if (typeof value === "function" || typeof value === "symbol") return undefined;
	if (value instanceof Error) {
		const stack = value.stack?.split("\n").slice(0, 12).join("\n");
		return { name: value.name, message: redactHead(value.message), stack: stack === undefined ? undefined : redactHead(stack) };
	}
	if (value instanceof ArrayBuffer) return `[binary, ${value.byteLength} bytes]`;
	if (ArrayBuffer.isView(value)) return `[${value.constructor.name}, ${value.byteLength} bytes]`;
	if (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) {
		const o: Record<string, unknown> = {};
		value.forEach((v, k) => (o[k] = SECRET_KEY.test(k) ? MASK : sanitize(v, depth + 1, ancestors, limits)));
		return o;
	}
	if (typeof value !== "object") return String(value);
	if (ancestors.has(value)) return "[circular]";
	if (depth >= limits.depth) return Array.isArray(value) ? `[${value.length} items]` : "{…}";
	ancestors.add(value);
	let out: unknown;
	if (Array.isArray(value)) {
		const head = value.slice(0, limits.items).map((v) => sanitize(v, depth + 1, ancestors, limits));
		out = value.length > limits.items ? [...head, `… ${value.length - limits.items} more`] : head;
	} else {
		const fields: Record<string, unknown> = {};
		let n = 0;
		for (const [k, v] of Object.entries(value)) {
			if (n++ >= 60) {
				fields["…"] = "more fields";
				break;
			}
			fields[k] = isSecretField(k, v) ? MASK : sanitize(v, depth + 1, ancestors, limits);
		}
		out = fields;
	}
	ancestors.delete(value);
	return out;
}

/** The value's size as JSON, infinite if it can't be written as any. */
export function jsonLength(v: unknown): number {
	try {
		return (JSON.stringify(v) ?? "").length;
	} catch {
		return Number.POSITIVE_INFINITY;
	}
}

/** Sanitized data that fits `MAX_DATA_CHARS`: shrunk level by level, then cut as text. */
export function compactData(data: unknown): unknown {
	let out: unknown;
	for (const limits of LEVELS) {
		out = sanitize(data, 0, new WeakSet(), limits);
		if (jsonLength(out) <= MAX_DATA_CHARS) return out;
	}
	let text: string;
	try {
		text = JSON.stringify(out) ?? "";
	} catch {
		text = String(out);
	}
	return `${text.slice(0, MAX_DATA_CHARS)}… (${text.length} chars, shortened)`;
}
