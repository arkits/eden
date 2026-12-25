import { defineConfig } from "vite";

/** The preload script. Sandboxed preloads have to be a single CommonJS file. */
export default defineConfig({
	build: {
		target: "chrome140",
		outDir: "out",
		emptyOutDir: false,
		minify: false,
		lib: { entry: "src/preload.ts", formats: ["cjs"], fileName: () => "preload.cjs" },
		rolldownOptions: { external: ["electron"] },
	},
});
