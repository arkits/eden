/**
 * Phones close a page that takes too much memory without telling it. So while the game is on screen it keeps a note of
 * what it is doing, and takes the note away when it is left, reloaded or put in the background. A note that is still
 * there when the page next opens was left by a page that was killed.
 */
export type Doing = "loading" | "title" | "playing";
export interface Note {
	stage: Doing;
	release: string;
	startedAt: number;
	seenAt: number;
	venue?: string;
	time?: string;
	quality?: string;
}

const KEY = "eden.running";

export class Watch {
	private readonly note: Note;
	private readonly storage: Storage;
	private shown = false;

	constructor(storage: Storage, release: string, now = Date.now()) {
		this.storage = storage;
		this.note = { stage: "loading", release, startedAt: now, seenAt: now };
	}

	/** What the last page was doing when it was killed, if it was. Only tells once. */
	killed(): Note | undefined {
		try {
			const text = this.storage.getItem(KEY);
			this.storage.removeItem(KEY);
			return text ? (JSON.parse(text) as Note) : undefined;
		} catch {
			return undefined;
		}
	}
	/** The page has come on screen or gone from it. */
	show(shown: boolean) {
		this.shown = shown;
		this.write();
	}
	update(facts: Partial<Note> = {}, now = Date.now()) {
		Object.assign(this.note, facts, { seenAt: now });
		this.write();
	}
	private write() {
		try {
			if (this.shown) this.storage.setItem(KEY, JSON.stringify(this.note));
			else this.storage.removeItem(KEY);
		} catch {
			// Private windows may refuse storage.
		}
	}
}
