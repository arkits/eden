import { clamp, damp } from "../core/math.ts";
import type { Actor } from "../render/players.ts";

/** Metres a second across the crease. */
const PACE = 1.15;
/** Metres either side of their guard, enough to reach a wide ball or to give themselves room. */
const RANGE = 0.6;

/** The striker moving across the crease before the stroke, as the player asks. */
export class Shuffle {
	private readonly actor: Actor;
	private readonly side: 1 | -1;
	private pace = 0;
	/** Where the player last left them, which is where any help starts from. */
	private left = 0;
	/** Metres from their guard, positive towards the off side. */
	moved = 0;

	constructor(actor: Actor, side: 1 | -1) {
		this.actor = actor;
		this.side = side;
	}

	/**
	 * `way` is -1, 0 or +1 along the ground's X. Only until a stroke begins. `line` is where they should stand for the
	 * ball, in the same metres as `moved`, and `help` the share of the way there they go by themselves.
	 */
	step(way: number, dt: number, line?: number, help = 0) {
		let pace = way * this.side * PACE;
		if (way || line === undefined) this.left = this.moved;
		else if (help) {
			const to = clamp(this.left + (line - this.left) * help, -RANGE, RANGE);
			pace = clamp((to - this.moved) * 9, -PACE, PACE);
		}
		this.pace = damp(this.pace, pace, 16, dt);
		const to = clamp(this.moved + this.pace * dt, -RANGE, RANGE);
		const by = to - this.moved;
		if (Math.abs(by) < 1e-5) return;
		this.moved = to;
		this.actor.sidle(by * this.side);
	}
}
