import type { Contact } from "../sim/batting.ts";
import type { DeliveryPlan } from "../sim/delivery.ts";
import type { BallResult } from "../sim/rules.ts";
import type { Action } from "./input.ts";

export const LESSONS = ["drive", "loft", "block", "bat", "bowl", "release"] as const;
export type Lesson = (typeof LESSONS)[number];
export const bowling = (lesson: Lesson) => lesson === "bowl" || lesson === "release";

export type Cue =
	| "watch"
	| "hit"
	| "watchRun"
	| "call"
	| "running"
	| "aim"
	| "lift"
	| "aimFirst"
	| "back"
	| "short"
	| "defend"
	| "bat"
	| "choose"
	| "move"
	| "start"
	| "meter"
	| "gold"
	| "bowl"
	| "release"
	| "played";

/** A guided ball waits at the same cues used in a match. The last ball of each section runs in real time. */
export class Drill {
	readonly lesson: Lesson;
	cue: Cue;
	private readonly show: (cue: Cue, waiting: boolean) => void;
	private origin?: DeliveryPlan["target"];
	private offset?: number;

	constructor(lesson: Lesson, show: (cue: Cue, waiting: boolean) => void) {
		this.lesson = lesson;
		this.show = show;
		this.cue = ({ drive: "watch", loft: "aim", block: "back", bat: "bat", bowl: "choose", release: "bowl" } as const)[
			lesson
		];
		show(this.cue, this.waiting);
	}

	private set(cue: Cue) {
		if (cue === this.cue) return;
		this.cue = cue;
		this.show(cue, this.waiting);
	}

	get waiting() {
		return ["hit", "lift", "aimFirst", "defend", "call", "gold"].includes(this.cue);
	}

	/** Real seconds from the ideal start of the swing. */
	swing(offset: number) {
		if (offset < 0) return;
		if (this.cue === "watch") this.set("hit");
		if (this.cue === "aim") this.set("lift");
		if (this.cue === "short") this.set("defend");
	}

	contact() {
		this.set(this.lesson === "drive" ? "watchRun" : "played");
	}

	safeRun() {
		if (this.cue === "watchRun") this.set("call");
	}

	landing({ target, variation }: DeliveryPlan) {
		if (this.lesson !== "bowl" || this.cue === "meter") return;
		this.origin ??= target;
		const moved = Math.hypot(target.x - this.origin.x, target.z - this.origin.z) > 0.08;
		this.set(variation === "stock" ? "choose" : moved ? "start" : "move");
	}

	meter(pin: number, ideal: number) {
		if (this.cue === "meter" && pin >= ideal) this.set("gold");
	}

	/** Only the press the bowler actually used counts, even if the player double-taps. */
	released(pin: number, ideal: number) {
		this.offset = pin - ideal;
		this.set("played");
	}

	/** Return true only for actions that should reach the match script. */
	accept(a: Action, aiming: boolean) {
		if (a === "pause" || a === "camera") return true;
		if (a === "sim") return false;
		if (this.cue === "lift" && a === "loft" && !aiming) this.set("aimFirst");
		if (this.cue === "back" && a === "back") {
			this.set("short");
			return true;
		}
		if (this.cue === "call" && a === "run") {
			this.set("running");
			return true;
		}
		if (
			(this.cue === "hit" && a === "ground") ||
			((this.cue === "lift" || this.cue === "aimFirst") && a === "loft" && aiming) ||
			(this.cue === "defend" && a === "defend")
		) {
			this.set("played");
			return true;
		}
		if (this.cue === "gold" || this.cue === "release") return a === "ground";
		if (this.cue === "bowl" || this.cue === "start") {
			if (a === "ground") this.set(this.cue === "start" ? "meter" : "release");
			return a !== "loft";
		}
		if (this.cue === "choose" || this.cue === "move") return a !== "ground" && a !== "loft";
		if (this.lesson === "drive" && a === "run") return false;
		return this.cue === "bat" || this.cue === "running" || this.cue === "played";
	}

	/** Check timing and the actual outcome before offering the next lesson. */
	result(c: Contact, plan: DeliveryPlan, r: BallResult): { passed: boolean; tip: string } {
		if (bowling(this.lesson)) {
			if (plan.noball) return { passed: false, tip: "That late release cost a no-ball. Press before the red zone." };
			if (this.offset === undefined)
				return { passed: false, tip: "Press once to start, then again as the white line reaches gold." };
			if (r.extra === "wide")
				return { passed: false, tip: "Too wide. Aim closer to the stumps so the batter can reach the ball." };
			if (plan.release < 0.6)
				return {
					passed: false,
					tip: this.offset < 0 ? "Too early. Let the line travel further." : "Too late. Press as the line enters gold.",
				};
			return {
				passed: true,
				tip:
					this.lesson === "bowl"
						? "The closer you release to gold, the closer the ball lands to your marker."
						: "Six legal balls make an over. In a match, pick a new bowler each over and use Field to cover gaps.",
			};
		}
		if (r.wicket) {
			const tip = {
				runout: "The throw beat you to the stumps. Call one run when Safe appears.",
				caught: "Caught before the bounce. Aim for a gap between fielders.",
				bowled: "The ball hit your stumps. Play straight as the ring turns green.",
				lbw: "Your leg blocked the ball in front of the stumps. Meet it with the bat on green.",
				stumped: "The keeper broke the stumps while you were out of your crease. Stay back for this one.",
			}[r.wicket.how];
			return { passed: false, tip };
		}
		if (this.lesson === "drive" && c.v && !r.runs)
			return { passed: false, tip: "No safe run there. Try hitting into a gap and wait for the Safe cue." };
		if (this.lesson === "drive" && r.boundary && c.v)
			return {
				passed: true,
				tip: "That reached the boundary. No need to run! Repeat to practise calling a single when Safe appears.",
			};
		if (this.lesson === "bat" && (c.quality === "edge" || c.quality === "mistimed")) {
			return {
				passed: false,
				tip:
					Math.abs(c.timing) < 0.05
						? "Your timing was close. Try a ground shot without aiming to let the batter pick the stroke."
						: c.timing < 0
							? "You made contact a little early. Wait for green."
							: "You made contact a little late. Swing sooner.",
			};
		}
		if (!c.v) {
			const tip =
				c.quality === "leave"
					? "No shot this time. Start your swing as the ring turns green."
					: Math.abs(c.timing) < 0.05
						? "Try a straighter shot. Let the batter line up with the ball."
						: c.timing < 0
							? "Too early. Wait for the ring to grow and turn green."
							: "Too late. Start the swing just before the ball reaches the bat.";
			return { passed: false, tip };
		}
		const tip = {
			drive:
				"Swapping ends safely earns one run. A boundary scores four or six without running. Auto-run can take safe singles for you in matches.",
			loft: "Clear the boundary on the full for six. Reach it after a bounce for four. A catch before the bounce costs a wicket.",
			block: "Going back gives you time against a short ball. Step down the pitch to meet a fuller one.",
			bat: "Now switch sides. Keep the runs down and take wickets by hitting the stumps or catching the ball before it bounces.",
		}[this.lesson];
		return { passed: true, tip };
	}
}
