/**
 * A response's body as text, or null once it passes `max` characters. It is given up as it arrives:
 * a body with no Content-Length, or a false one, could fill memory before its size is checked.
 */
export async function readCapped(response: Response, max: number): Promise<string | null> {
	if (!response.body) return response.text().then((text) => (text.length > max ? null : text));
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		text += decoder.decode(value, { stream: true });
		if (text.length > max) {
			void reader.cancel().catch(() => undefined);
			return null;
		}
	}
}
