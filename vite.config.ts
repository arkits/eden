import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { transformWithOxc } from "vite";
import { defineConfig } from "vitest/config";

const release = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "dev";

/** Hash what vercel.json lets browsers keep. See src/core/asset.ts. */
const assets = Object.fromEntries(
	["models", "audio"].flatMap((dir) =>
		readdirSync(`public/${dir}`, { recursive: true, withFileTypes: true })
			.filter((f) => f.isFile())
			.map((f) => {
				const file = `${f.parentPath}/${f.name}`.replaceAll("\\", "/");
				const hash = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 10);
				return [file.slice(file.indexOf("public/") + 6), hash];
			}),
	),
);

/** Build src/sw.ts once everything else is in place, since it needs the name of every file. */
async function serviceWorker(dir: string) {
	const shell = readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((f) => f.isFile())
		.map((f) => `${f.parentPath}/${f.name}`.replaceAll("\\", "/").slice(dir.length))
		// Models and sounds are stored as they are used. The rest of these are never asked for by the game.
		.filter((f) => !(f in assets) && !/\.(map|woff)$|^\/(og\.jpg|robots\.txt|sitemap\.xml|sw\.js)$/.test(f))
		.sort();
	const hash = createHash("sha256");
	for (const f of shell) hash.update(f).update(readFileSync(dir + f));
	const { code } = await transformWithOxc(readFileSync("src/sw.ts", "utf8"), "sw.ts", {
		define: {
			__VERSION__: JSON.stringify(hash.digest("hex").slice(0, 10)),
			__SHELL__: JSON.stringify(shell.map((f) => (f === "/index.html" ? "/" : f))),
			__MEDIA__: JSON.stringify(Object.entries(assets).map(([path, v]) => `${path}?v=${v}`)),
		},
	});
	writeFileSync(`${dir}/sw.js`, code);
}

export default defineConfig({
	define: { __RELEASE__: JSON.stringify(release), __ASSETS__: JSON.stringify(assets) },
	build: { target: "es2023", sourcemap: "hidden", chunkSizeWarningLimit: 1600 },
	plugins: [
		// The loading screen shows before any file has arrived, so its logo has to be in the page itself.
		{
			name: "logo",
			transformIndexHtml: (html) => html.replace("<!-- assets/logo.svg -->", readFileSync("assets/logo.svg", "utf8")),
		},
		{
			name: "service-worker",
			writeBundle: { order: "post", sequential: true, handler: (o) => serviceWorker(o.dir as string) },
		},
		// Source maps go to Sentry only when CI provides a token.
		process.env.SENTRY_AUTH_TOKEN
			? sentryVitePlugin({
					org: "archit-khode",
					project: "eden",
					authToken: process.env.SENTRY_AUTH_TOKEN,
					release: { name: release },
					telemetry: false,
					sourcemaps: { filesToDeleteAfterUpload: ["dist/**/*.map"] },
				})
			: undefined,
	],
	test: { include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup.ts"] },
});
