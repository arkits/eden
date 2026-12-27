import { clamp } from "../core/math.ts";
import type { Actor } from "../render/players.ts";
import { FOOT_SHIFT, type Footwork } from "../sim/batting.ts";

/** Real seconds before the ball is let go at which the batter sets off. */
const LEAD = 0.25;
/** Share of the ball's flight after which it is too late to change their mind. */
const COMMIT = 0.45;
/** Metres a second, down the pitch and back into the crease. */
const PACE = { advance: 2.6, back: 1.3 };

/** The striker's feet before the stroke: which way the player sent them, and how far they have got. */
export class Feet {
	choice: Footwork = "front";
	/** Metres moved from the stance, negative towards the bowler. */
	moved = 0;
	private readonly actor: Actor;

	constructor(actor: Actor) {
		this.actor = actor;
	}

	/** Where the choice puts them, in metres from the stance. */
	get shift() {
		return FOOT_SHIFT[this.choice];
	}

	/**
	 * Ask for a move, or for the same one again to call it off. `flown` is the share of the flight that has gone. False
	 * once they are on their way down the pitch, or the ball is too close.
	 */
	choose(f: Footwork, flown = 0): boolean {
		if (flown > COMMIT || (this.choice === "advance" && this.moved < 0)) return false;
		this.choice = this.choice === f ? "front" : f;
		return true;
	}

	/** `left` real seconds until the ball is let go, below zero once it is on its way. Only until a stroke begins. */
	step(left: number, dt: number) {
		const { actor, moved } = this;
		const to = this.shift - moved;
		if (left > LEAD || !dt) return;
		const down = this.choice === "advance";
		const by = clamp(to, -PACE.advance * dt, PACE.back * dt);
		if (Math.abs(by) < 1e-4) {
			// There, and set. The backlift picks up from the stance.
			if (actor.clip === "bat_walk") actor.play("bat_stance", { fade: 0.18 });
			return;
		}
		if (down) actor.play("bat_walk", { fade: 0.14, speed: 1.7 });
		this.moved += by;
		actor.group.position.z += by;
	}
}
