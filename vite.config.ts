import { sentryVitePlugin } from "@sentry/vite-plugin";
import { defineConfig } from "vitest/config";

const release = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "dev";

export default defineConfig({
	define: { __RELEASE__: JSON.stringify(release) },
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
