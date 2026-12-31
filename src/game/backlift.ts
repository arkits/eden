import { clamp, smoothstep } from "../core/math.ts";
import { type BattingStyle, battingStyle } from "../data/styles.ts";
import type { Player } from "../data/teams.ts";
import type { Actor } from "../render/players.ts";

const LIFT = "bat_trigger";
/** Clip time with the bat waiting half way up, and at the top. */
const WAIT = 0.35;
const TOP = 0.48;

/** The striker's bat before the swing: picked up as the bowler runs in, kept moving, and taken to the top for the ball. */
export class Backlift {
	private readonly actor: Actor;
	private readonly style: BattingStyle;
	private life = 0;

	constructor(actor: Actor, player: Player) {
		this.actor = actor;
		this.style = battingStyle(player);
	}

	/** `left` real seconds until the ball is let go, below zero once it is on its way. Only until a stroke begins. */
	step(left: number, dt: number) {
		const { actor } = this;
		const { pickup, trigger, pump, beat } = this.style;
		if (left > pickup) return actor.awaits(left - pickup);
		if (actor.clip === "bat_stance") actor.play(LIFT, { fade: 0.2 });
		if (actor.clip !== LIFT) return;
		const up = smoothstep(pickup, pickup - 0.5, left);
		const top = smoothstep(trigger, trigger - 0.25, left);
		this.life += dt;
		const sway = Math.sin(this.life * beat) * pump * up * (1 - 0.6 * top);
		actor.sync(clamp(WAIT * up + (TOP - WAIT) * top + sway, 0, 0.5));
	}
}
