/**
 * What makes a value safe and small enough for the developer log. Exports of the log get shared, so
 * secrets (tokens, authorisation codes, OAuth state, PKCE verifiers, cookies, Authorization headers)
 * and what names a person (e-mail addresses, Spotify accounts, devices, home folders) are masked in
 * messages, URLs and data alike, as fields or inside free text.
 */

const MAX_DATA_CHARS = 8_000;
const MASK = "•••";
/**
 * How much text past what is shown is scanned with it, so that a secret cut in two is still known for
 * one. The last `CUT_CHARS` of what was scanned may hold the first half of another: never shown.
 */
const SCAN_PAST = 600;
const CUT_CHARS = 120;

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

/** Names of fields, parameters and headers that hold secrets, in snake_case, camelCase or with dashes. */
const SECRET_KEY =
	/^(?:(?:auth(?:orization)?_?)?code|(?:expected_?)?state|sp_(?:dc|key)|sid|session_?id|nonce|pwd|jwt|\S*(?:tokens?|secrets?|passwords?|passphrase|verifier|cookies?|authorization|credentials?|(?:api|private)[_-]?key))$/i;
/** "code: 404" and "state: paused" are no secrets: outside a URL or data, the value has to look like one. */
const WEAK_KEY = /^(?:code|state)$/i;
const LONG_VALUE = /[\w.~+/=-]{16}/y;
/** Header values hold spaces and semicolons: they end with the line. */
const HEADER_KEY = /(?:cookies?|authorization)$/i;
/** Fields that say who someone is. */
const PERSONAL_KEY = /^(?:e-?mail|display_?name|user_?name|birth_?date)$/i;

const isHidden = (key: string) => SECRET_KEY.test(key) || PERSONAL_KEY.test(key);

const NOTHING = /^(?:null|undefined|true|false)?$/;

/** A name, then `=` or `:`, with whatever quotes and backslashes JSON inside JSON puts around them. */
const PAIR = /(^|[^\w-])([\w-]{1,64})(\\{0,16}["']?\s{0,8}[=:]\s{0,8}(\\{0,16}["'])?)/g;
/** The same percent-encoded, once or more: a URL inside another one's query. */
const ENCODED_PAIR = /(%(?:25){0,4}[0-9a-f]{2})([a-z_-][\w-]{0,63}?)((?:%(?:25){0,4}(?:20|22|27|3a|3d)){1,8})/gi;

/** Where the text that `pattern` (sticky) takes from `from` on ends. */
function endOf(pattern: RegExp, text: string, from: number): number {
	pattern.lastIndex = from;
	return from + (pattern.exec(text)?.[0].length ?? 0);
}

/** Where the value that starts at `from` ends. `quote` is what opened it: an answer cut off lacks the closing one. */
function valueEnd(text: string, from: number, quote: string | undefined, header: boolean): number {
	if (quote === '"') return endOf(/(?:[^"\\]|\\[^])*/y, text, from);
	if (quote) {
		const end = text.indexOf(quote, from);
		return end < 0 ? text.length : end;
	}
	return endOf(header ? /[^\r\n"']*/y : /[^&#\s"'<>]*/y, text, from);
}

/** Masks the value of every `name=value` and `"name": value` whose name is a secret's. */
function maskPairs(text: string): string {
	let out = "";
	let done = 0;
	PAIR.lastIndex = 0;
	for (let m = PAIR.exec(text); m; m = PAIR.exec(text)) {
		const from = PAIR.lastIndex;
		const [, before, key, separator, quote] = m;
		// The next name may follow at once, as in "a=code=…".
		PAIR.lastIndex = from - 1;
		if (!isHidden(key)) continue;
		const parameter = before ? /[?&#]/.test(before) : separator === "=";
		if (WEAK_KEY.test(key) && !quote && !parameter && endOf(LONG_VALUE, text, from) === from) continue;
		const end = valueEnd(text, from, quote, HEADER_KEY.test(key));
		if (NOTHING.test(text.slice(from, end))) continue;
		out += text.slice(done, from) + MASK;
		done = end;
		PAIR.lastIndex = Math.max(end, from - 1);
	}
	return out + text.slice(done);
}

function maskEncodedPairs(text: string): string {
	let out = "";
	let done = 0;
	ENCODED_PAIR.lastIndex = 0;
	for (let m = ENCODED_PAIR.exec(text); m; m = ENCODED_PAIR.exec(text)) {
		const from = ENCODED_PAIR.lastIndex;
		if (!isHidden(m[2])) {
			// The escapes after this name can come before the next one.
			ENCODED_PAIR.lastIndex = from - m[3].length;
			continue;
		}
		const end = endOf(/[^%&#\s"'<>]*/y, text, from);
		out += text.slice(done, from) + MASK;
		done = end;
		ENCODED_PAIR.lastIndex = end;
	}
	return out + text.slice(done);
}

/** A run of text as long as a token: masked if it starts as Spotify's or a JWT does, or looks random. */
const maskRun = (run: string) =>
	/^(?:[AB]Q|eyJ)/.test(run) || (/[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run)) ? MASK : run;

/** Text with none of these holds nothing to mask. Most of an API's answer is that. */
const SUSPECT =
	/[=@]|%40|%3d|%22|token|code|verif|secret|passw|passph|authori|state|cookie|credential|key|sid|nonce|pwd|jwt|session|e-?mail|display|username|user_name|birth|bearer|basic |home|users?[/\\:%]|JSON/i;

/** Mask secrets and names inside free text. The patterns are linear, so crafted text can't stall them. */
export function redactText(text: string): string {
	const long = text.length >= 60;
	if (!long && !SUSPECT.test(text)) return text;
	let out = text;
	if (SUSPECT.test(text)) {
		out = maskPairs(out);
		if (/%(?:25)*(?:3d|22|3a)/i.test(out)) out = maskEncodedPairs(out);
		out = out
			.replace(/\bBearer(?:\s|%20|\+)+[^\s"',;•]+/gi, `Bearer ${MASK}`)
			.replace(/\bBasic\s+[A-Za-z0-9+/]{24,}={0,2}/g, `Basic ${MASK}`)
			// A name and password in front of a URL's host.
			.replace(/\/\/[^\s/?#@"'<>]{1,200}@/g, `//${MASK}@`)
			// The start of what JSON.parse was given, which can be a token or a private file.
			.replace(/(Unexpected token .{1,12}?, )[^]{0,200}?( is not valid JSON)/g, `$1${MASK}$2`)
			.replace(/(JSON Parse error: Unexpected identifier )"[^"]*"?/g, `$1${MASK}`)
			.replace(/[\w.+-]{1,64}(?:@|%40)[\w-]{1,63}(?:\.[\w-]{1,63}){0,4}\.[a-z]{2,24}/gi, MASK)
			.replace(HOME, "~")
			.replace(/(\buser(?::|%3A)|\/users?\/)[^\s/?#:"'<>\\%•]+/g, `$1${MASK}`);
	}
	return long ? out.replace(/[\w.-]{60,}/g, maskRun) : out;
}

/**
 * A home folder, which carries its owner's account name, in any system's spelling and inside JSON and
 * URLs. Lowercase "/users/" is Spotify's API, unless a drive letter or a backslash comes first.
 */
const NAME = `(?:[^\\\\/:*?"<>|\\r\\n]{1,64}?(?=[\\\\/]|%2F|%5C)|[^\\s\\\\/:*?"'<>|%&]{1,64})`;
const HOME = new RegExp(
	`(?:/{0,3}[A-Za-z](?::|%3A)(?:[\\\\/]{1,4}|%2F|%5C)[Uu]sers|\\\\{1,4}(?:[Uu]sers|home)|(?:/|%2F)(?:Users|home))(?:[\\\\/]{1,4}|%2F|%5C)${NAME}`,
	"g",
);

/** `text`, masked, and cut to `limit` characters with an ellipsis. */
export function redactHead(text: string, limit = 100_000): string {
	const scanned = limit + SCAN_PAST;
	if (text.length <= scanned) {
		const whole = redactText(text);
		return whole.length > limit ? `${whole.slice(0, limit)}…` : whole;
	}
	const masked = redactText(text.slice(0, scanned));
	return `${masked.slice(0, Math.min(limit, masked.length - CUT_CHARS))}…`;
}

/** Mask secrets in a URL (or in the whole text, if it doesn't parse) and keep it short. */
export function redactUrl(url: string): string {
	let out = url;
	try {
		const u = new URL(url, "http://local.invalid");
		// Names may be percent-encoded, which the text patterns don't undo.
		const secret = [...new Set(u.searchParams.keys())].filter((key) => SECRET_KEY.test(key));
		if (secret.length) {
			for (const key of secret) u.searchParams.set(key, MASK);
			out = u.origin === "http://local.invalid" ? `${u.pathname}${u.search}${u.hash}` : u.toString();
			// The percent-encoded mask back into dots.
			out = out.replaceAll(encodeURIComponent(MASK), MASK);
		}
	} catch {
		// Not a URL after all: masked as plain text below.
	}
	return redactHead(out, 500);
}

/** A file path with the user's home folder shown as `~`. */
export function withoutHome(path: string): string {
	return path.replace(/^(?:\/home\/|\/Users\/|[a-z]:[\\/]Users[\\/])[^/\\]+/i, "~");
}

/** Null, undefined and booleans reveal nothing, so fields like `authorization: undefined` stay readable. */
const isSecretField = (key: string, value: unknown) => isHidden(key) && value != null && typeof value !== "boolean";

/** The fields of an object that name someone: an account's, or the name its owner gave a device. */
function isPersonalField(owner: object, key: string): boolean {
	if ("type" in owner && owner.type === "user") return key !== "type" && key !== "product";
	return key === "name" && ("is_active" in owner || "volume_percent" in owner);
}

/** An error's own fields that say what went wrong, such as SpotifyError's. */
const ERROR_FIELDS = ["status", "code", "reason", "retryAfter"];

const MAX_FIELDS = 60;

interface Copying {
	limits: Limits;
	/** How many more characters it may take: past that, what is left becomes "…" at once. */
	left: number;
	/** The objects above the one being copied, so a loop is cut while a value that appears twice is copied both times. */
	above: WeakSet<object>;
}

/** What an object whose contents aren't fields comes down to, or undefined for any other. */
function summarised(value: object): string | undefined {
	if (value instanceof ArrayBuffer) return `[binary, ${value.byteLength} bytes]`;
	if (ArrayBuffer.isView(value)) return `[${value.constructor.name}, ${value.byteLength} bytes]`;
	// Not a file's name, which its owner may have given it.
	if (value instanceof Blob) return `[${value.constructor.name}, ${value.size} bytes]`;
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
	if (value instanceof RegExp || value instanceof URL) return String(value);
	// Its fields lead to the whole page, by way of React's.
	if (value instanceof Node) return `<${value.nodeName.toLowerCase()}>`;
	return undefined;
}

function copyText(text: string, job: Copying): string {
	const limit = job.limits.string;
	const masked = redactHead(text, limit);
	job.left -= masked.length + 2;
	return text.length > limit && masked.endsWith("…") ? `${masked} (${text.length} chars)` : masked;
}

function copyError(error: Error, depth: number, job: Copying): unknown {
	const { limits } = job;
	const out: Record<string, unknown> = { name: redactHead(String(error.name), 100), message: copyText(String(error.message), job) };
	for (const field of ERROR_FIELDS) {
		const value = (error as unknown as Record<string, unknown>)[field];
		if (typeof value === "number" || (typeof value === "string" && /^[A-Za-z_ -]{1,40}$/.test(value))) out[field] = value;
	}
	const stack = error.stack?.split("\n").slice(0, 12).join("\n");
	if (stack !== undefined) {
		out.stack = redactHead(stack, limits.string * 6);
		job.left -= stack.length;
	}
	if (depth < limits.depth) {
		if (error.cause !== undefined) out.cause = copy(error.cause, depth + 1, job);
		if ("errors" in error && Array.isArray(error.errors)) out.errors = copy(error.errors, depth + 1, job);
	}
	return out;
}

function copyList(list: unknown[], depth: number, job: Copying): unknown {
	// Headers and form fields can come as pairs.
	if (list.length === 2 && typeof list[0] === "string" && isSecretField(list[0], list[1])) return [list[0], MASK];
	const { items } = job.limits;
	const head = list.slice(0, items).map((v) => copy(v, depth + 1, job));
	return list.length > items ? [...head, `… ${list.length - items} more`] : head;
}

function copyFields(value: object, depth: number, job: Copying): unknown {
	const listed = value instanceof Map || value instanceof URLSearchParams || value instanceof Headers;
	// { name: "Authorization", value: "…" }, as some tools write headers.
	const header = "name" in value && typeof value.name === "string" && SECRET_KEY.test(value.name);
	const out: Record<string, unknown> = {};
	let n = 0;
	for (const entry of listed ? value : Object.keys(value)) {
		if (n++ >= MAX_FIELDS) {
			out["…"] = "more fields";
			break;
		}
		const name = Array.isArray(entry) ? String(entry[0]) : (entry as string);
		const key = redactHead(name, 200);
		job.left -= key.length + 4;
		let field: unknown = "[unreadable]";
		try {
			const v: unknown = Array.isArray(entry) ? entry[1] : (value as Record<string, unknown>)[name];
			const hidden = isSecretField(name, v) || (v != null && (isPersonalField(value, name) || (header && name === "value")));
			field = hidden ? MASK : copy(v, depth + 1, job);
		} catch {
			// A getter that throws.
		}
		// Assigned, a field named "__proto__" would become the copy's prototype.
		if (key === "__proto__") Object.defineProperty(out, key, { value: field, enumerable: true });
		else out[key] = field;
	}
	return out;
}

function copy(value: unknown, depth: number, job: Copying): unknown {
	if (typeof value === "function" || typeof value === "symbol") return undefined;
	if (job.left < 0) return "…";
	if (typeof value === "string") return copyText(value, job);
	job.left -= 4;
	if (value == null || typeof value === "number" || typeof value === "boolean") return value;
	if (typeof value !== "object") return String(value);
	const summary = summarised(value);
	if (summary !== undefined) return copyText(summary, job);
	if (job.above.has(value)) return "[circular]";
	const list = value instanceof Set ? [...value] : Array.isArray(value) ? value : null;
	if (depth >= job.limits.depth && !(value instanceof Error)) return list ? `[${list.length} items]` : "{…}";
	job.above.add(value);
	const out = value instanceof Error ? copyError(value, depth, job) : list ? copyList(list, depth, job) : copyFields(value, depth, job);
	job.above.delete(value);
	return out;
}

/** A copy with secrets masked, strings and lists shortened, binary data summarised and depth limited. */
export function sanitize(value: unknown): unknown {
	return copy(value, 0, { limits: LEVELS[0], left: Number.POSITIVE_INFINITY, above: new WeakSet() });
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
		const job: Copying = { limits, left: MAX_DATA_CHARS, above: new WeakSet() };
		out = copy(data, 0, job);
		// Without room left, it isn't whole: the next level says more about all of it.
		if ((job.left >= 0 || limits === LEVELS.at(-1)) && jsonLength(out) <= MAX_DATA_CHARS) return out;
	}
	const text = JSON.stringify(out) ?? "";
	return `${text.slice(0, MAX_DATA_CHARS)}… (${text.length} chars, shortened)`;
}
