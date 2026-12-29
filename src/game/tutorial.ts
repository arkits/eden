import type { AudioDesk } from "../audio/audio.ts";
import { isSpin, type Player, type Sides } from "../data/teams.ts";
import type { VenueId } from "../data/venues.ts";
import { aimLine, type DeliveryPlan, LENGTHS } from "../sim/delivery.ts";
import type { Appeal } from "../sim/reviews.ts";
import { type BallResult, ballText, type MatchResult } from "../sim/rules.ts";
import type { TutorialHud } from "../ui/tutorial.ts";
import { type BallScene, type Detail, Director } from "./director.ts";
import type { Action, Input } from "./input.ts";
import { bowling, Drill, LESSONS, type Lesson } from "./lesson.ts";
import type { Stage } from "./stage.ts";

/** One real delivery per attempt, with no changes to the scorebook, career or match settings. */
export class Tutorial extends Director {
	private readonly panel: TutorialHud;
	private plan!: DeliveryPlan;
	private choice: "next" | "retry" | "leave" = "retry";

	constructor(stage: Stage, hud: TutorialHud, audio: AudioDesk, input: Input, venue: VenueId, sides: Sides) {
		super(stage, hud, audio, input, { venue, human: sides[0], difficulty: "easy", overs: 20, autoRun: false }, sides);
		this.panel = hud;
	}

	override async run(): Promise<MatchResult> {
		const start = await this.panel.intro();
		if (start !== "leave") {
			for (let i = LESSONS.indexOf(start); i < LESSONS.length; ) {
				const lesson = LESSONS[i] as Lesson;
				const m = this.match;
				if (bowling(lesson) && m.current.batting === this.o.human) {
					m.current.complete = true;
					m.nextInnings();
				}
				if (!m.bowlerCard) {
					const bowlers = m.eligibleBowlers();
					const seamer = bowlers.find((p) => p.bowl && !isSpin(p.bowl)) ?? (bowlers[0] as Player);
					m.setBowler(seamer.id);
					m.striker.balls = 24;
					// Outside the powerplay the straight fielders are deep enough to leave a single.
					if (!bowling(lesson)) m.current.balls = 72;
					this.newInnings();
				}
				// In the alley a slip leaves a gap for a drive past the bowler.
				this.aiPreset = lesson === "drive" && this.o.venue === "gully" ? "attack" : "balanced";
				this.variation = 0;
				this.resetTarget();
				this.panel.clear();
				this.panel.lesson = lesson;
				this.drill = new Drill(lesson, (cue, waiting) => this.panel.coach(lesson, cue, waiting));
				await this.ball();
				this.drill = undefined;
				if (this.choice === "leave") break;
				if (this.choice === "next") i++;
			}
		}
		this.abandon();
		return { text: "Tutorial ended" };
	}

	override abandon() {
		this.input.keepAim(false);
		this.input.setStick(0, 0);
		this.stage.holdBall();
		super.abandon();
	}

	// Calls are manual throughout practice, even after a visit to Settings.
	override assist() {}

	override get replayable() {
		return false;
	}

	override tick(dt: number, draw = true) {
		// Keep accepting aim, shots and Pause while the players and ball are still.
		super.tick(this.drill?.waiting ? 0 : dt, draw);
	}

	protected override act(a: Action) {
		if (this.clock.paused || !this.drill) return;
		if (this.panel.root.querySelector(".panel")) {
			// The field editor owns these actions until the player returns to the pitch.
			if (a === "back" || a === "field") super.act(a);
			return;
		}
		const { x, y } = this.input.aim();
		if (this.drill.accept(a, Math.hypot(x, y) > 0.3)) super.act(a);
	}

	protected override async preBall(s: BallScene) {
		const drill = this.drill as Drill;
		if (bowling(drill.lesson)) {
			const plan = await super.preBall(s);
			if (!plan) return undefined;
			this.plan = plan;
		} else {
			const ready = this.clock.real + 0.8;
			await this.clock.each((_, dt) => {
				this.showAim(s);
				this.shuffle(s, dt);
				return this.clock.real >= ready && drill.cue !== "back";
			});
			const line = 0.1 * s.side;
			this.plan = aimLine(
				s.bowler,
				{
					variation: "stock",
					target: { x: line, z: drill.lesson === "block" ? LENGTHS.short : LENGTHS.full },
					release: 1,
					effort: 0.3,
					noball: false,
				},
				this.pitch,
				s.from,
				line,
			);
		}
		return this.plan;
	}

	protected override livePlay(...args: Parameters<Director["livePlay"]>) {
		if (!args[4] && this.drill && !bowling(this.drill.lesson)) this.drill.contact();
		return super.livePlay(...args);
	}

	protected override async decide(_s: BallScene, a: Appeal) {
		return { out: a.truth === "out", checked: false };
	}
	protected override async thirdUmpire() {
		return false;
	}

	protected override async finishBall(_s: BallScene, r: BallResult, { contact }: Detail) {
		this.clock.scale = 1;
		this.stage.recorder.stop();
		this.stage.forget();
		this.panel.clear();
		await this.clock.wait(0.65);
		const drill = this.drill as Drill;
		const { passed, tip } = drill.result(contact, this.plan, r);
		this.choice = await this.panel.recap(drill.lesson, ballText(r), passed, tip);
		return { overComplete: false, inningsComplete: false, matchComplete: false, hatTrick: false };
	}
}
