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
	/** Metres from their guard, positive towards the off side. */
	moved = 0;

	constructor(actor: Actor, side: 1 | -1) {
		this.actor = actor;
		this.side = side;
	}

	/** `way` is -1, 0 or +1 along the ground's X. Only until a stroke begins. */
	step(way: number, dt: number) {
		this.pace = damp(this.pace, way * this.side * PACE, 16, dt);
		const to = clamp(this.moved + this.pace * dt, -RANGE, RANGE);
		const by = to - this.moved;
		if (Math.abs(by) < 1e-5) return;
		this.moved = to;
		this.actor.sidle(by * this.side);
	}
}
