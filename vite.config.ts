import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { transformWithOxc } from "vite";
import { defineConfig } from "vitest/config";
import { leftOut } from "./src/render/unpack.ts";
import { besideFile, forPhones, smaller, stripped } from "./tools/textures/pictures.ts";

const release = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "dev";

/** The game loads the packed copy of a picture. What that was made from is for making it again. */
const original = (file: string) => file.endsWith(".webp") && existsSync(besideFile(file));

/** What phones get. The same as `shrink` for low in src/render/quality.ts. */
const PHONE = 4;

/** Leave those out of the build, and out of the models, and add copies for phones. See tools/textures/pack.mjs. */
function packedPictures(dir: string) {
	for (const f of readdirSync("public/models", { recursive: true, encoding: "utf8" })) {
		const file = `public/models/${f}`.replaceAll("\\", "/");
		const built = dir + file.slice("public".length);
		if (original(file)) rmSync(built);
		const model = file.endsWith(".glb") && stripped(file);
		if (model) writeFileSync(built, model);
		if (!file.endsWith(".ktx2")) continue;
		const packed = readFileSync(file);
		const drop = leftOut(packed.readUInt32LE(20), packed.readUInt32LE(24), PHONE);
		writeFileSync(forPhones(built), smaller(packed, drop));
	}
}

/** Hash what vercel.json lets browsers keep. See src/core/asset.ts. */
const assets = Object.fromEntries(
	["models", "audio"].flatMap((dir) =>
		readdirSync(`public/${dir}`, { recursive: true, withFileTypes: true })
			.filter((f) => f.isFile())
			.map((f) => `${f.parentPath}/${f.name}`.replaceAll("\\", "/"))
			.filter((file) => !original(file))
			.map((file) => {
				const hash = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 10);
				return [file.slice(file.indexOf("public/") + 6), hash];
			}),
	),
);

/** Only the build makes the copies for phones, so without one those get the full pictures. */
const withCopies = {
	...assets,
	...Object.fromEntries(
		Object.entries(assets)
			.filter(([path]) => path.endsWith(".ktx2"))
			.map(([path, hash]) => [forPhones(path), hash]),
	),
};

/** Build src/sw.ts once everything else is in place, since it needs the name of every file. */
async function serviceWorker(dir: string) {
	const shell = readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((f) => f.isFile())
		.map((f) => `${f.parentPath}/${f.name}`.replaceAll("\\", "/").slice(dir.length))
		// Models and sounds are stored as they are used. The rest of these are never asked for by the game.
		.filter((f) => !(f in withCopies) && !/\.(map|woff)$|^\/(og\.jpg|robots\.txt|sitemap\.xml|sw\.js)$/.test(f))
		.sort();
	const hash = createHash("sha256");
	for (const f of shell) hash.update(f).update(readFileSync(dir + f));
	const { code } = await transformWithOxc(readFileSync("src/sw.ts", "utf8"), "sw.ts", {
		define: {
			__VERSION__: JSON.stringify(hash.digest("hex").slice(0, 10)),
			__SHELL__: JSON.stringify(shell.map((f) => (f === "/index.html" ? "/" : f))),
			__MEDIA__: JSON.stringify(Object.entries(withCopies).map(([path, v]) => `${path}?v=${v}`)),
		},
	});
	writeFileSync(`${dir}/sw.js`, code);
}

export default defineConfig(({ command }) => ({
	define: {
		__RELEASE__: JSON.stringify(release),
		__ASSETS__: JSON.stringify(command === "build" ? withCopies : assets),
	},
	build: { target: "es2023", sourcemap: "hidden", chunkSizeWarningLimit: 1600 },
	plugins: [
		// The loading screen shows before any file has arrived, so its logo has to be in the page itself.
		{
			name: "logo",
			transformIndexHtml: (html) => html.replace("<!-- assets/logo.svg -->", readFileSync("assets/logo.svg", "utf8")),
		},
		{
			name: "packed-pictures",
			writeBundle: { order: "post", sequential: true, handler: (o) => packedPictures(o.dir as string) },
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
	test: {
		include: ["tests/**/*.test.ts"],
		setupFiles: ["tests/setup.ts"],
		// One limit for every test, only there to end one that hangs. Many tests are seconds or minutes of solid work, and
		// take several times as long when the machine is busy, so tighter limits failed a different test each time.
		testTimeout: 600_000,
	},
}));
