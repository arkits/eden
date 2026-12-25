import { builtinModules } from "node:module";
import { defineConfig } from "vite";

/** The main process, as one ES module. Electron and the Steam library stay outside. */
export default defineConfig({
	build: {
		target: "node24",
		outDir: "out",
		emptyOutDir: true,
		minify: false,
		lib: { entry: "src/main.ts", formats: ["es"], fileName: () => "main.js" },
		rolldownOptions: { external: ["electron", "steamworks-ffi-node", /^node:/, ...builtinModules] },
	},
});
