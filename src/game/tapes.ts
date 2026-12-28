import type { Player } from "../data/teams.ts";
import type { GullyGlass } from "../render/gullyGlass.ts";
import type { Actor } from "../render/players.ts";
import type { Moved } from "../render/replay.ts";
import { type Done, fetchBack, type Order, type Packed, store } from "../render/tape.ts";

/** Which ball it was, and what the replay cameras need to know about it. */
export interface BallInfo {
	/** Where its result is, or will be: `match.innings[innings].log[ball]`. */
	innings: number;
	ball: number;
	/** Over and ball, as commentators count them: the sixth ball of the first over is 0.6. */
	number: string;
	striker: Player;
	bowler: Player;
	/** 1 for a right-handed batter, and for a right-arm bowler. */
	side: 1 | -1;
	arm: 1 | -1;
}

/** Someone in a recording, so that they can be brought back after they have left the ground. */
export type Role = Pick<Actor, "costume" | "side" | "player" | "hidden" | "worn"> & {
	bat: boolean;
	/** The umpire at the bowler's end. */
	main: boolean;
};
export type Struck = GullyGlass["struck"];

/** One ball, packed away. */
export interface Tape {
	info: BallInfo;
	cast: Role[];
	far: boolean;
	glass: Struck;
	marks: ReadonlyMap<string, number>;
	/** As in the recorder, with the place in the cast of whoever it is. */
	moved?: Omit<Moved, "actor"> & { who: number };
	packed: Promise<Packed>;
	bytes: number;
}

/** Megabytes to keep. A whole T20 takes about 90, and a phone has little more to spare. */
const ROOM = { phone: 100, other: 400 };

/** Every ball of the match, as far as there is room. */
export class Tapes {
	readonly all: Tape[] = [];
	private readonly room: number;
	private readonly press = new Press();

	constructor(phone = false) {
		this.room = (phone ? ROOM.phone : ROOM.other) * 1024 * 1024;
	}

	/** `matters` says which balls to hold on to for longest. */
	add(
		tape: Omit<Tape, "packed" | "bytes">,
		frames: Float32Array[],
		slack: Float32Array,
		matters: (t: Tape) => boolean,
	) {
		const kept: Tape = { ...tape, packed: this.press.store(frames, slack), bytes: 0 };
		this.all.push(kept);
		kept.packed.then(
			({ blob }) => {
				kept.bytes = blob.size;
				this.trim(matters);
			},
			// One ball fewer to look back at is no reason to stop the match.
			() => this.drop(kept),
		);
	}
	frames(tape: Tape): Promise<Float32Array[]> {
		return tape.packed.then((p) => this.press.fetch(p));
	}
	clear() {
		this.all.length = 0;
		this.press.close();
	}

	private drop(tape: Tape) {
		const at = this.all.indexOf(tape);
		if (at >= 0) this.all.splice(at, 1);
	}
	/** Make room by letting the oldest go, ordinary balls first. */
	private trim(matters: (t: Tape) => boolean) {
		let bytes = this.all.reduce((sum, t) => sum + t.bytes, 0);
		while (bytes > this.room && this.all.length > 1) {
			const old = this.all.find((t) => t.bytes && !matters(t)) ?? (this.all[0] as Tape);
			this.drop(old);
			bytes -= old.bytes;
		}
	}
}

/** Packs and unpacks out of the way of the picture. */
class Press {
	private worker?: Worker;
	private broken = typeof Worker === "undefined";
	private count = 0;
	private readonly waiting = new Map<number, { done(d: Done): void; failed(e: Error): void }>();

	async store(frames: Float32Array[], slack: Float32Array): Promise<Packed> {
		if (this.broken) return store(frames, slack);
		const done = await this.ask({ frames, slack }, frames.map((f) => f.buffer) as ArrayBuffer[]);
		return (done as Extract<Done, { packed: unknown }>).packed;
	}
	async fetch(packed: Packed): Promise<Float32Array[]> {
		if (this.broken) return fetchBack(packed);
		return ((await this.ask({ packed })) as Extract<Done, { frames: unknown }>).frames;
	}
	close() {
		this.worker?.terminate();
		this.worker = undefined;
		this.fail("The match is over");
	}

	private ask(what: { frames: Float32Array[]; slack: Float32Array } | { packed: Packed }, give: ArrayBuffer[] = []) {
		const id = this.count++;
		return new Promise<Done>((done, failed) => {
			this.waiting.set(id, { done, failed });
			this.hire().postMessage({ id, ...what } satisfies Order, give);
		});
	}
	private hire() {
		if (this.worker) return this.worker;
		const worker = new Worker(new URL("../render/tape.ts", import.meta.url), { type: "module" });
		worker.onmessage = ({ data }: MessageEvent<Done>) => {
			const w = this.waiting.get(data.id);
			this.waiting.delete(data.id);
			if ("error" in data) w?.failed(new Error(data.error));
			else w?.done(data);
		};
		// It could not even start, so nothing sent to it will come back. Do without from here on.
		worker.onerror = (e) => {
			this.broken = true;
			this.worker = undefined;
			this.fail(e.message || "Recordings could not be packed");
		};
		this.worker = worker;
		return worker;
	}
	private fail(why: string) {
		for (const w of this.waiting.values()) w.failed(new Error(why));
		this.waiting.clear();
	}
}
