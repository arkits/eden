import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SaveName } from "./bridge.d.ts";

export const SAVE_NAMES: readonly SaveName[] = ["profile", "match", "scenarios", "tournament", "scene", "settings"];
const LIMIT = 4_000_000;

/** Small JSON files, written so that a crash or power cut never leaves half a file behind. */
export class Saves {
	private readonly root: string;
	constructor(root: string) {
		this.root = root;
	}
	/** `save/` is synced by Steam Cloud. Settings belong to one machine, so they stay outside it. */
	path(name: SaveName) {
		return name === "settings" ? join(this.root, "settings.json") : join(this.root, "save", `${name}.json`);
	}
	read(name: SaveName): string | null {
		for (const file of [this.path(name), `${this.path(name)}.bak`]) {
			try {
				const text = readFileSync(file, "utf8");
				JSON.parse(text);
				return text;
			} catch {
				// Missing or damaged. Try the previous version, then give up quietly.
			}
		}
		return null;
	}
	write(name: SaveName, text: string | null) {
		const file = this.path(name);
		if (text === null) {
			rmSync(file, { force: true });
			rmSync(`${file}.bak`, { force: true });
			return;
		}
		if (text.length > LIMIT) throw new Error(`${name} save is too large`);
		JSON.parse(text);
		mkdirSync(dirname(file), { recursive: true });
		const tmp = `${file}.tmp`;
		writeFileSync(tmp, text, { flush: true });
		try {
			renameSync(file, `${file}.bak`);
		} catch {
			// First save.
		}
		renameSync(tmp, file);
	}
}
