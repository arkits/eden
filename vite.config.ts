import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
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

export default defineConfig({
	define: { __RELEASE__: JSON.stringify(release), __ASSETS__: JSON.stringify(assets) },
	build: { target: "es2023", sourcemap: "hidden", chunkSizeWarningLimit: 1600 },
	plugins: [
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
