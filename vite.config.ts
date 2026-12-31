import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Content Security Policy for hosted web builds (the desktop app's is in tauri.conf.json). */
function webCsp(): Plugin {
	return {
		name: "statsify-web-csp",
		apply: "build",
		transformIndexHtml(html) {
			if (process.env.TAURI_ENV_PLATFORM) return html;
			// Browsers hash a script with its lines ended by \n, however the file ends them (Git on Windows: \r\n).
			const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)]
				.filter((m) => !/\bsrc\s*=/i.test(m[1]))
				.map((m) => `'sha256-${createHash("sha256").update(m[2].replace(/\r\n?/g, "\n")).digest("base64")}'`);
			const policy = [
				"default-src 'self'",
				`script-src 'self' ${hashes.join(" ")} https://sdk.scdn.co`,
				"style-src 'self' 'unsafe-inline'",
				"img-src 'self' data: blob: https://*.scdn.co https://*.spotifycdn.com https://*.fbsbx.com https://*.fbcdn.net",
				"font-src 'self' data:",
				"connect-src 'self' https://api.spotify.com https://accounts.spotify.com https://*.spotify.com wss://*.spotify.com https://lrclib.net",
				"media-src 'self' blob: https://*.scdn.co https://*.spotifycdn.com",
				"frame-src https://open.spotify.com https://sdk.scdn.co",
				"worker-src 'self' blob:",
				"object-src 'none'",
				"base-uri 'none'",
				"form-action 'none'",
			].join("; ");
			return html.replace("<head>", `<head>\n\t\t<meta http-equiv="Content-Security-Policy" content="${policy}" />`);
		},
	};
}

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
	plugins: [react(), tailwindcss(), webCsp()],
	define: {
		__APP_VERSION__: JSON.stringify(version),
	},
	// Keeps the Rust compiler's output visible while `npm run desktop:dev` runs Vite.
	clearScreen: false,
	server: {
		// Spotify rejects "localhost" redirect URIs.
		host: "127.0.0.1",
		port: 5173,
		strictPort: true,
	},
	preview: {
		host: "127.0.0.1",
		port: 4173,
		strictPort: true,
	},
	envPrefix: ["VITE_", "TAURI_ENV_"],
	build: {
		// The oldest browsers Tailwind 4 supports.
		target: ["es2022", "chrome111", "safari16"],
		// Inside the stylesheet, a small font file would hold up the first paint for characters few pages show.
		assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined),
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{ name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
						{ name: "router", test: /node_modules[\\/]react-router/ },
						// Not all of @tanstack: start-up doesn't need the list virtualiser.
						{ name: "query", test: /node_modules[\\/]@tanstack[\\/](query-core|react-query)[\\/]/ },
						// The rest of the start-up code in one file rather than a dozen small ones, each a
						// round trip on a slow connection without HTTP/2.
						{ name: "app", tags: ["$initial"] },
						// Every page has the first, the pages that show what's kept the second, and those that play a list the rest.
						{
							name: "Feedback",
							test: /app[\\/](components[\\/](ui[\\/]Feedback|library[\\/]KeptCopyNotice|player[\\/]PlayButton)\.tsx|player[\\/]usePressed\.ts)$/,
						},
						// What a list is searched with, and what brings that search back.
						{ name: "filter", test: /app[\\/](components[\\/]ui[\\/]FilterInput\.tsx|lib[\\/](search|backState)\.ts)$/ },
						// Shared by half the pages, in slivers of a kilobyte or less.
						{
							name: "pageOptions",
							test: /app[\\/](settings[\\/](pageOptions|start)\.ts|components[\\/](pageOptions[\\/](ViewOptions|StartHere|useStartGone)|ui[\\/]ChoiceMenu|customise[\\/]CustomisableSections)\.tsx?)$/,
						},
					],
				},
			},
		},
	},
	worker: {
		format: "es",
	},
});
