import type { Contact } from "../sim/batting.ts";
import type { DeliveryPlan } from "../sim/delivery.ts";
import type { Action } from "./input.ts";

export const LESSONS = ["drive", "loft", "block", "bat", "bowl", "release"] as const;
export type Lesson = (typeof LESSONS)[number];
export const bowling = (lesson: Lesson) => lesson === "bowl" || lesson === "release";

export type Cue =
	| "watch"
	| "hit"
	| "call"
	| "running"
	| "aim"
	| "lift"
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
		return ["hit", "lift", "defend", "call", "gold"].includes(this.cue);
	}

	/** Real seconds from the ideal start of the swing. */
	swing(offset: number) {
		if (offset < 0) return;
		if (this.cue === "watch") this.set("hit");
		if (this.cue === "aim") this.set("lift");
		if (this.cue === "short") this.set("defend");
	}

	contact() {
		this.set(this.lesson === "drive" ? "call" : "played");
	}

	landing({ target, variation }: DeliveryPlan) {
		if (this.lesson !== "bowl" || this.cue === "meter") return;
		this.origin ??= target;
		const moved = Math.hypot(target.x - this.origin.x, target.z - this.origin.z) > 0.08;
		this.set(variation === "stock" ? "choose" : moved ? "start" : "move");
	}

	meter(pin: number, ideal: number) {
		if (this.cue === "meter" && pin >= ideal) this.set("gold");
		if (this.cue === "release" && pin > 0) this.offset = pin - ideal;
	}

	/** Return true only for actions that should reach the match script. */
	accept(a: Action, aiming: boolean) {
		if (a === "pause" || a === "camera") return true;
		if (a === "sim") return false;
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
			(this.cue === "lift" && a === "loft" && aiming) ||
			(this.cue === "defend" && a === "defend") ||
			(this.cue === "gold" && a === "ground") ||
			(this.cue === "release" && a === "ground" && this.offset !== undefined)
		) {
			this.set("played");
			return true;
		}
		if (this.cue === "bowl" || this.cue === "start") {
			if (a === "ground") this.set(this.cue === "start" ? "meter" : "release");
			return a !== "loft";
		}
		if (this.cue === "choose" || this.cue === "move") return a !== "ground" && a !== "loft";
		return this.cue === "bat" || this.cue === "running" || this.cue === "played";
	}

	/** Judge the skill being practised independently of where the fielders happen to be. */
	result(c: Contact, plan: DeliveryPlan): { passed: boolean; tip: string } {
		if (bowling(this.lesson)) {
			if (plan.noball) return { passed: false, tip: "That late release cost a no-ball. Press before the red zone." };
			if (this.cue !== "played")
				return { passed: false, tip: "Press once to start, then again as the white line reaches gold." };
			if (plan.release < 0.6)
				return {
					passed: false,
					tip:
						this.offset !== undefined && this.offset < 0
							? "Too early. Let the line travel further."
							: "Too late. Press as the line enters gold.",
				};
			return {
				passed: true,
				tip:
					this.lesson === "bowl"
						? "The closer you release to gold, the closer the ball lands to your marker."
						: "Six legal balls make an over. In a match, pick a new bowler each over and use Field to cover gaps.",
			};
		}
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
