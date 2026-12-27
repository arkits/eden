import * as THREE from "three";
import type { AudioDesk } from "../audio/audio.ts";
import { type Line, versus } from "../audio/lines.ts";
import { clamp, damp, Rng, smoothstep, type Vec3, wrapAngle } from "../core/math.ts";
import { battingStyle, type RunUp, runUp } from "../data/styles.ts";
import { isSpin, type Player, type Sides, STYLE_LABEL, TEAMS, type TeamId } from "../data/teams.ts";
import { crowdSides, VENUES, type Venue, type VenueId } from "../data/venues.ts";
import type { BallReport } from "../profile.ts";
import { type Actor, contactAt, rootAt } from "../render/players.ts";
import {
	aiField,
	aiPickBowler,
	aiPlan,
	aiRunMargin,
	aiShot,
	aiTiming,
	DIFFICULTY,
	type Difficulty,
} from "../sim/ai.ts";
import { BALL_R, CREASE_Z, newBall, ROPE_X, ROPE_Z, STUMPS_Z, stepAir } from "../sim/ballistics.ts";
import {
	byeChance,
	type Contact,
	chooseShot,
	lbwCheck,
	offPads,
	pastKeeper,
	playShot,
	readBall,
	resolveMiss,
	type ShotIntent,
	type ShotName,
	steer,
	suitability,
	type TimingCue,
	timingCue,
	timingSpread,
} from "../sim/batting.ts";
import { conditions, slippery } from "../sim/conditions.ts";
import {
	bowl,
	type Delivery,
	type DeliveryPlan,
	expectedLine,
	isWide,
	LENGTHS,
	lengthName,
	variationsFor,
} from "../sim/delivery.ts";
import { type FieldPreset, keeperSpot, keeperUp, type Position, placeField } from "../sim/field.ts";
import { type Extras, releaseReach, scorePlay, settledness, sideOf, simulateBall } from "../sim/headless.ts";
import { type Fielder, makeFielders, Play, type PlayEvent } from "../sim/play.ts";
import {
	type Appeal,
	aiReviews,
	freshReviews,
	lbwAppeal,
	missAppeal,
	nickAppeal,
	type Review,
	type Reviews,
	reviewed,
	spendReview,
} from "../sim/reviews.ts";
import {
	type BallResult,
	type BatterCard,
	type BowlerCard,
	type Innings,
	Match,
	type MatchResult,
	oversText,
	type RecordOutcome,
} from "../sim/rules.ts";
import { type Hud, howOut, reviewsLeft } from "../ui/hud.ts";
import { angleOf, type Moment, type Shot, shots, TIGHT } from "./camera.ts";
import { celebration, type Gesture, type Joy, joy, occasion, type Solo, winners } from "./celebration.ts";
import { Clock } from "./clock.ts";
import { type Cutaway, type OverShot, pickBusy, pickCutaway, pickOverShot } from "./cutaway.ts";
import type { Action, Input } from "./input.ts";
import { BackingUp, bailsOff, DOWN, LivePlay } from "./liveplay.ts";
import { Opening, type Scene } from "./opening.ts";
import { drawScreens } from "./scoreboard.ts";
import { STANCE_Z, type Stage } from "./stage.ts";
import { pickStrip, type Strip } from "./strips.ts";

export interface MatchOptions {
	overs: number;
	venue: VenueId;
	difficulty: Difficulty;
	/** Side the player controls. Undefined lets the computer play itself. */
	human?: TeamId;
	/** Batters judge ordinary runs by themselves. */
	autoRun: boolean;
	seed?: number;
	/** Shots to open with, instead of a random choice. */
	opening?: Scene[];
	/** A match picked up from a save. */
	resume?: { match: Match; midOver: boolean; reviews: Reviews };
	/** Told about every ball and the result, for saves, records and achievements. */
	watch?: {
		ball(report: BallReport | undefined, match: Match, reviews: Reviews): void;
		review(won: boolean): void;
		finished(match: Match, result: MatchResult, played: number): void;
	};
}

/** Real seconds from pressing a shot button to the bat reaching the ball. */
const SWING = 0.3;
/** The landing marker on easy says when to play. It also grows on "now", so it does not rely on colour alone. */
const CUES: Record<TimingCue, [color: number, size: number]> = {
	wait: [0xff4d3d, 1],
	ready: [0xffd21f, 1],
	now: [0x1fff5a, 1.35],
	late: [0xff4d3d, 1],
};
/**
 * Seconds of release meter: the pin sets off this long before the ball is let go. The same for every bowler of a kind,
 * however long their own run-up, so nobody is harder to time than anybody else.
 */
const METER = { pace: 15 / 5.4 + 1.2, spin: 4.6 / 3.3 + 1.43 };
const IDEAL = 0.86;
/** Seconds from the ball reaching the keeper's gloves to the bails coming off. */
const STUMPING = 0.2;
/** Seconds before release at which the non-striker starts to back up. */
const BACK_UP = 1.1;
/** How fast the bat comes up after a hard hit, for the strokes whose clips are slower than the real thing. */
const THROUGH: Partial<Record<ShotName, number>> = {
	loft_straight: 1.7,
	loft_cover: 1.1,
	slog_mid: 1.2,
	slog_sweep: 1.3,
	pull: 1.7,
	hook: 1.7,
	cut: 1.4,
	flick: 1.4,
	drive_straight: 1.45,
	drive_cover: 1.45,
	drive_on: 1.45,
};

/** Strokes a batter goes down the pitch for. */
const CHARGE = /^(loft|slog_mid|drive)/;
/** Seconds a side has to ask for a review. */
const REVIEW_TIME = 15;
/** Metres across the drawn bat, and down it from the top of the handle to the part of the blade that a ball may pass. */
const BAT_WIDTH = 0.11;
const BLADE: [number, number] = [0.4, 0.8];
/** A run-out goes upstairs when the batter is short, or home, by less than this many seconds. */
const CHECK = { short: 0.12, home: 0.3 };

interface BallScene {
	i: Innings;
	bowler: Player;
	striker: Player;
	nonStriker: Player;
	side: 1 | -1;
	spin: boolean;
	/** The keeper is standing up to the stumps. */
	up: boolean;
	arm: 1 | -1;
	fielders: Fielder[];
	spots: Position[];
	bowlerActor: Actor;
	batActor: Actor;
	keeper: Actor;
	keeperAt: Position;
	backing: BackingUp;
	runUp: RunUp;
	from: Vec3;
	/** Bowler's root position when the delivery clip starts, and when the run-up starts. */
	clip: "bowl_fast" | "bowl_spin";
	startX: number;
	clipZ: number;
	runZ: number;
}
/** Now and then, one of these for the second commentator. */
const remark = (odds: number, ...lines: Line[]) =>
	Math.random() < odds ? lines[Math.floor(Math.random() * lines.length)] : undefined;
/** One look at a replay: the shot, the stretch of the recording it covers, and how fast that runs. */
interface Angle {
	/** Asked for once everyone is posed as they were at the start. */
	shot(): Shot;
	from: number;
	to: number;
	rate(t: number): number;
}
/** What is known about a ball besides its result. */
interface Detail {
	contact: Contact;
	delivery: Delivery;
	dropped?: boolean;
	beaten?: boolean;
	edgeBehind?: boolean;
	catcher?: Player;
	/** Whoever threw the wicket down. */
	thrower?: Player;
	land?: Vec3;
	/** The third umpire has been through it already, so it needs no other replay. */
	checked?: boolean;
}
type Miss = "bowled" | "pads" | "keeper" | "stumped" | "playedOn";

/** Hit hard, off the middle or near it. */
const big = (c: Contact) => c.quality !== "edge" && Math.hypot(c.v?.x ?? 0, c.v?.y ?? 0, c.v?.z ?? 0) > 21;

const V = (p: Vec3) => new THREE.Vector3(p.x, p.y, p.z);

/** Plays out a whole match: one long script on the clock, with the picture, sound and score kept together. */
export class Director {
	readonly clock = new Clock();
	readonly match: Match;
	private readonly stage: Stage;
	private readonly hud: Hud;
	private readonly audio: AudioDesk;
	private readonly input: Input;
	private readonly o: MatchOptions;
	private readonly rng: Rng;
	/** For the choice of pictures, which must never change how a seeded match plays out. */
	private readonly dice: Rng;
	private lastCut?: Cutaway;
	private lastOver?: OverShot;
	private readonly unsubscribe: () => void;
	private readonly reviews: Reviews = {};
	private preset: FieldPreset = "balanced";
	private aiPreset: FieldPreset = "balanced";
	private variation = 0;
	private readonly marker = { x: 0.12, z: LENGTHS.good as number };
	private batCam: "end" | "batter" = "end";
	private skipped = false;
	private canSkip = false;
	private simTo?: "over" | "innings";
	private ballsSeen = 0;
	/** Balls the player has taken part in, rather than simulated. */
	private played = 0;
	/** The last celebration and the delivery it followed, so that the next one differs and leaves a gap. */
	private savoured?: { gestures: Gesture[]; ball: number };
	/** Deliveries since the last strip of numbers. */
	private quiet = 0;
	private midOver = false;
	/** The ball being bowled or just finished. */
	private scene?: BallScene;
	private onAction?: (a: Action) => void;
	/** Where the main camera is in its zoom. */
	private moment: Moment = { toRelease: 0, flight: 0 };
	onPause?: () => void;
	/** Last camera shot of live play, restored after a replay. */
	private readonly ends: Record<"near" | "far", Record<"S" | "N" | "E" | "W", [number, number, number]>>;

	constructor(stage: Stage, hud: Hud, audio: AudioDesk, input: Input, o: MatchOptions, sides: Sides) {
		this.stage = stage;
		stage.arena.onKnock = (what, speed) => {
			// The stumps have their own sound, played by whoever knows how they were hit.
			if (what === "stumps") return;
			const loud = clamp(speed / 12, 0.08, 0.7);
			this.audio.sfx(what === "turf" ? "bounce" : "pad", what === "turf" ? loud * 0.5 : loud);
		};
		this.hud = hud;
		this.audio = audio;
		this.input = input;
		this.o = o;
		this.rng = new Rng(o.seed);
		this.dice = new Rng(o.seed);
		this.match = o.resume?.match ?? new Match(o.overs, ...sides);
		if (o.resume) this.midOver = o.resume.midOver;
		const c = stage.stadium.info.cameras;
		const [S, N] = c.end_S[2] < 0 ? [c.end_S, c.end_N] : [c.end_N, c.end_S];
		const [E, W] = c.side_E[0] > 0 ? [c.side_E, c.side_W] : [c.side_W, c.side_E];
		const turned = ([x, y, z]: [number, number, number]): [number, number, number] => [-x, y, -z];
		this.ends = { near: { S, N, E, W }, far: { S: turned(N), N: turned(S), E: turned(W), W: turned(E) } };
		stage.setEnd(false);
		this.unsubscribe = input.on((a) => this.act(a));
	}

	// ---------------------------------------------------------------- plumbing

	/** Camera positions in the stands, S behind the bowler, for whichever end is bowling. */
	private get gantry() {
		return this.stage.farEnd ? this.ends.far : this.ends.near;
	}
	private get tune() {
		return DIFFICULTY[this.o.difficulty];
	}
	/** The ground at the time of day this match is really played. */
	private get venue(): Venue {
		return { ...VENUES[this.o.venue], time: this.stage.world.night ? "night" : "day" };
	}
	/** Easier games have butterfingered opponents and safe hands on the player's own side. */
	private get slips() {
		if (this.o.human === undefined) return 1;
		return this.humanBats ? this.tune.slips.theirs : this.tune.slips.ours;
	}
	private get humanBats() {
		return this.o.human !== undefined && this.match.current.batting === this.o.human;
	}
	private get humanBowls() {
		return this.o.human !== undefined && this.match.current.bowling === this.o.human;
	}

	private act(a: Action) {
		if (a === "pause") return this.onPause?.();
		if (this.clock.paused) return;
		if (a === "sim") {
			this.simTo ??= "over";
			this.skipped = true;
			return;
		}
		if (this.canSkip && (a === "skip" || a === "ground")) this.skipped = true;
		if (a === "camera") this.batCam = this.batCam === "end" ? "batter" : "end";
		this.onAction?.(a);
	}
	simulateTo(end: "over" | "innings") {
		this.simTo = end;
		this.skipped = true;
	}
	abandon() {
		this.clock.close();
		this.unsubscribe();
	}

	/** Advance everything by one frame. */
	tick(dt: number, draw = true) {
		const step = Math.min(dt, 0.05);
		const gdt = this.clock.tick(step);
		const real = this.clock.paused ? 0 : step;
		this.stage.update(gdt, real);
		if (draw) this.stage.render(gdt, real || 0.0001);
		this.audio.update(step, this.stage.mood);
	}

	/** Hold for a moment. The player can skip ahead. */
	private async beat(seconds: number, skippable = true) {
		if (this.skipped) return;
		this.canSkip = skippable;
		await this.clock.wait(seconds, () => this.skipped);
		this.canSkip = false;
	}
	/** Do something every frame until it is over, or the player has seen enough. */
	private async until(step: (dt: number) => boolean) {
		if (this.skipped) return;
		this.canSkip = true;
		await this.clock.each((_, dt) => step(dt) || this.skipped);
		this.canSkip = false;
	}
	private endSkip() {
		this.skipped = false;
		this.canSkip = false;
		this.hud.skippable(false);
	}
	private mood() {
		const m = this.match;
		const i = m.current;
		const late = i.balls / (i.maxOvers * 6);
		const rr = m.requiredRate;
		const tight = rr !== undefined && late > 0.6 ? clamp(1 - Math.abs(rr - 9.5) / 9, 0, 1) * 0.4 : 0;
		this.stage.mood = clamp(0.2 + late * 0.22 + tight, 0, 0.9);
	}
	private excite(level: number, seconds = 4) {
		this.stage.stadium.crowd.excite(level, seconds);
		this.audio.excite(level);
	}
	private face = (a: Actor) => () => a.headPosition();
	/** One player on a long lens from the boundary, `span` metres of them from top to bottom of the picture. */
	private closeUp(a: Actor, o: { span: number; angle: number; drop?: number; heading?: number }): Shot {
		const { span, angle, drop, heading = a.heading } = o;
		const tries = [angle, -angle, angle * 1.8, -angle * 1.8, 0, 0.9, -0.9, 1.2, -1.2];
		return this.fromRope(this.face(a), heading, span, tries, [a], drop);
	}
	/** The first of these angles from which nobody stands in the way, or the least blocked. */
	private fromRope(
		subject: () => THREE.Vector3,
		heading: number,
		span: number,
		tries: number[],
		who: readonly Actor[],
		drop?: number,
	) {
		const { x, z } = subject();
		const others = this.stage.allActors.filter((b) => !who.includes(b) && !b.hidden);
		const views = tries.map((angle) => {
			const [dx, dz] = [Math.sin(heading + angle), Math.cos(heading + angle)];
			// Out to just inside the boards, but not right across the ground.
			const [a, b] = [ROPE_X + 2.5, ROPE_Z + 2.5];
			const [A, B, C] = [
				(dx / a) ** 2 + (dz / b) ** 2,
				(x * dx) / a ** 2 + (z * dz) / b ** 2,
				(x / a) ** 2 + (z / b) ** 2 - 1,
			];
			const dist = Math.min(60, (Math.sqrt(Math.max(0, B * B - A * C)) - B) / A);
			// People may drift across the edges of the picture, but not in front of the subject.
			const cost = others.reduce(
				(sum, { group: { position: p } }) => {
					const along = (p.x - x) * dx + (p.z - z) * dz;
					if (along < 0.2 || along > dist) return sum;
					const clear = 0.45 + span * 0.4 * (1 - along / dist);
					return sum + Math.max(0, 1 - Math.abs((p.x - x) * dz - (p.z - z) * dx) / clear);
				},
				Math.max(0, 1 - dist / 25),
			);
			return { at: [x + dx * dist, 1.8, z + dz * dist] as [number, number, number], cost };
		});
		const best = views.reduce((best, view) => (view.cost < best.cost - 0.05 ? view : best));
		this.stage.world.setFocus(x, z, 9);
		return shots.long(subject, best.at, span, drop);
	}
	/** People in the stands, wherever there are seats in every ground. */
	private crowdShot(): Shot {
		return shots.crowd(this.dice.pick([35, 55, 125, 145, 215, 235, 305, 325]), this.dice.pick([1, -1]));
	}

	/** A look at someone else between balls. */
	private async cutaway(s: BallScene, after: "ball" | "beaten" | "boundary", seconds: number) {
		if (this.skipped) return;
		const { stage } = this;
		const who = pickCutaway(this.dice, after, this.lastCut);
		this.lastCut = who;
		const partner = stage.batter(s.nonStriker.id);
		if (who === "chat") {
			stage.camera.cut(this.confer([s.batActor, partner], [0, 1.4, -1.4], [3, 0, -3]));
			return this.beat(seconds + 0.6);
		}
		// Not the ones on the rope, who are looking away from every lens.
		const field = s.fielders
			.filter((f) => f.role === "field" && Math.hypot(f.x, f.z) < 50)
			.map((f) => stage.fielder(f.player.id));
		const ball = stage.ball.position;
		const nearest = field.reduce(
			(a, b) => (b.group.position.distanceTo(ball) < a.group.position.distanceTo(ball) ? b : a),
			s.keeper,
		);
		const actor = {
			bowler: s.bowlerActor,
			striker: s.batActor,
			partner,
			keeper: s.keeper,
			fielder: nearest,
			captain: this.captain(s),
			crowd: undefined,
		}[who];
		const busy = pickBusy(this.dice, who);
		if (busy) actor?.play(busy.clip, { fade: 0, from: busy.from, next: who === "bowler" ? "idle" : "bat_idle" });
		const angle = this.dice.range(0.2, 0.5) * this.dice.pick([1, -1]);
		stage.camera.cut(actor ? this.closeUp(actor, { span: this.dice.range(1.3, 1.7), angle }) : this.crowdShot());
		await this.beat(seconds);
	}

	private captain(s: BallScene) {
		return this.stage.fielder((TEAMS[s.i.bowling].players.find((p) => p.captain) as Player).id);
	}
	/** Bring a few of them together to talk, somewhere with room around it. */
	private confer(who: Actor[], xs: number[], zs: number[]): Shot {
		const [x, z] = this.clearest(xs, zs, ...who);
		const mid = new THREE.Vector3(x, 1.62, z);
		const side = this.dice.pick([0.5, -0.5]);
		const shot = this.fromRope(() => mid, Math.PI, 2.1, [side, side * 1.7, side * 0.4, -side], who, 0.35);
		const { pos } = shot(0, 0);
		const lens = Math.atan2(pos.x - x, pos.z - z);
		// Across the picture from each other, with any others at the back, and all of them open to the camera.
		const apart = who.length > 2 ? 0.8 : 0.55;
		who.forEach((a, k) => {
			const at = lens + 1.35 + (k / (who.length - 1)) * (2 * Math.PI - 2.7);
			const heading = at + Math.PI + clamp(wrapAngle(lens - at - Math.PI), -0.5, 0.5);
			a.place(x + Math.sin(at) * apart, z + Math.cos(at) * apart, heading);
		});
		who.forEach((a, k) => {
			a.play("talk", { fade: 0, from: k * 2.1, focus: who[(k + 1) % who.length]?.headPosition() });
		});
		return shot;
	}

	// ---------------------------------------------------------------- match

	async run(): Promise<MatchResult> {
		const m = this.match;
		this.newInnings();
		if (this.o.resume) {
			Object.assign(this.reviews, this.o.resume.reviews);
			await this.welcomeBack();
		} else await this.intro();
		for (;;) {
			await this.playInnings();
			if (m.result) break;
			await this.inningsBreak();
			m.nextInnings();
			this.simTo = undefined;
			this.newInnings();
		}
		await this.finish(m.result);
		this.unsubscribe();
		return m.result;
	}

	private newInnings() {
		const i = this.match.current;
		this.stage.setFielding(i.bowling);
		this.syncBatters();
		this.hud.score(this.match);
		drawScreens(this.stage, this.match);
		Object.assign(this.reviews, freshReviews(i));
		this.marker.x = 0.12;
		this.marker.z = LENGTHS.good;
	}
	private syncBatters() {
		const m = this.match;
		this.stage.setBatters(m.current.batting, [m.striker.player, m.nonStriker.player]);
	}

	private async intro() {
		const { stage, hud, audio, o, clock, match } = this;
		this.excite(0.5, 6);
		hud.visible(false);
		hud.skippable(true);
		void audio.music("intro");
		const time = stage.world.night ? "night" : "day";
		const derby = match.sides.includes("ind") && match.sides.includes("pak") && Math.random() < 0.4;
		if (derby && o.venue === "marine" && time === "night") audio.say("rivals_marine", 3);
		else if (derby && o.venue === "shalimar" && time === "day") audio.say("rivals_shalimar", 3);
		else audio.say(`intro_${o.venue}_${time}`, 3, { reply: versus(match.sides) });
		this.layoutIdle();
		const opening = new Opening(
			{
				stage,
				hud,
				clock,
				match,
				venue: o.venue,
				gantry: this.gantry.S,
				beat: (seconds) => this.beat(seconds),
				skipped: () => this.skipped,
				closeUp: (a, framing) => this.closeUp(a, framing),
				layout: () => this.layoutIdle(),
			},
			o.seed,
			o.opening,
		);
		await opening.play();
		this.endSkip();
		hud.visible(true);
		void audio.music(undefined);
	}

	/** Picking up a saved match: straight to the ground, with the state of play. */
	private async welcomeBack() {
		const { stage, hud, match: m } = this;
		const i = m.current;
		this.layoutIdle();
		stage.camera.cut(shots.glide([26, 3.2, -6], [15, 2.1, 5], [0, 1.4, 0], [0, 1.2, 5], 40, 6));
		hud.visible(true);
		hud.skippable(true);
		hud.lower(
			i.batting,
			`${TEAMS[i.batting].name} ${i.runs}/${i.wickets}`,
			m.runsNeeded === undefined
				? `After ${oversText(i.balls)} of ${i.maxOvers} overs`
				: `Need ${m.runsNeeded} from ${m.ballsLeft} balls`,
			[],
			3,
		);
		await this.beat(2.8);
		hud.clearLower();
		this.endSkip();
	}

	/** Everyone on the field, waiting. */
	private layoutIdle() {
		const m = this.match;
		const wk = TEAMS[m.current.bowling].players.find((p) => p.role === "wk") as Player;
		const others = TEAMS[m.current.bowling].players.filter((p) => p !== wk);
		const spots = placeField("balanced", 2, 1);
		others.forEach((p, k) => {
			const s = spots[k] ?? { x: 4, z: -16 };
			const a = this.stage.fielder(p.id);
			a.place(s.x, s.z, Math.atan2(-s.x, -s.z));
			a.loiter({ fade: 0 });
		});
		const k = this.stage.fielder(wk.id);
		k.place(0.6, 14, Math.PI);
		k.play("idle", { fade: 0 });
		this.stage.wickets.striker.reset();
		this.stage.wickets.bowler.reset();
		this.stage.ballHolder = k;
	}

	private async playInnings() {
		const m = this.match;
		const i = m.current;
		let newOver = !this.midOver;
		this.stage.setEnd(Math.floor(i.balls / 6) % 2 === 1);
		this.midOver = false;
		while (!i.complete) {
			if (this.simTo) {
				this.simulate();
				newOver = true;
				await this.beat(1.2);
				this.endSkip();
				if (i.complete) break;
				continue;
			}
			if (newOver) {
				await this.newOver();
				if (this.simTo) continue;
			}
			const out = await this.ball();
			if (!out) continue; // Interrupted by "simulate".
			newOver = out.overComplete;
			this.endSkip();
			if (out.overComplete && !out.inningsComplete) await this.overSummary();
		}
	}

	/** Play on without pictures until the end of the over or innings. */
	private simulate() {
		const m = this.match;
		const i = m.current;
		const to = this.simTo;
		if (i.balls % 6 === 0 && i.bowler && i.bowler !== i.previousBowler && !i.thisOver.length) m.setBowler(i.bowler);
		for (;;) {
			const r = simulateBall(this.rng, m, this.venue, this.o.difficulty, this.slips, this.reviews);
			if (r.overComplete || r.inningsComplete) this.o.watch?.ball(undefined, m, this.reviews);
			if (r.inningsComplete || (r.overComplete && to === "over")) break;
		}
		this.simTo = undefined;
		this.stage.guides.hideAll();
		this.hud.hints(undefined);
		this.hud.bowlMenu(undefined);
		this.hud.meter(undefined);
		this.syncBatters();
		this.stage.camera.cut(shots.glide([-43, 34, 60], [-36, 30, 56], [0, 3, -6], [0, 2, -2], 46, 4));
		this.hud.score(m);
		drawScreens(this.stage, m);
		this.hud.lower(
			i.batting,
			`${TEAMS[i.batting].name} ${i.runs}/${i.wickets}`,
			`After ${oversText(i.balls)} overs`,
			[],
			2.5,
		);
	}

	private async newOver() {
		const m = this.match;
		const i = m.current;
		const { hud, audio } = this;
		this.mood();
		// Alternate overs come from opposite ends.
		this.stage.setEnd((i.balls / 6) % 2 === 1);
		let p: Player;
		if (this.humanBowls) {
			const { arm } = this.setScene(aiPickBowler(this.rng, m), true);
			this.stage.camera.cut(shots.still(this.mainAt(arm)));
			p = await hud.chooseBowler(m);
		} else p = aiPickBowler(this.rng, m);
		m.setBowler(p.id);
		this.variation = 0;
		this.aiPreset = aiField(this.rng, m);
		hud.score(m);
		drawScreens(this.stage, m);
		const over = i.balls / 6 + 1;
		// The commentators take turns to call the match.
		if ((over - 1) % Math.max(1, Math.round(i.maxOvers / 4)) === 0) audio.swapCommentators();
		if (over === i.maxOvers && i.maxOvers > 1) audio.say("lastover", 2);
		else if (over === 1 && i.target !== undefined) audio.say(`chase_${i.batting}`, 1);
		else if (over === 1) audio.say(i.superOver ? "superover" : `first_${i.batting}`, 1);
		else if (over === m.powerplayOvers + 1 && !i.superOver) audio.say("powerplay", 1);
		else if (m.requiredRate !== undefined && m.requiredRate > 11 && over > 3) audio.say("pressure", 1, { chance: 0.5 });
		void audio.music(over >= i.maxOvers && i.target !== undefined ? "tension" : undefined, true);
		const card = m.bowlerCard as BowlerCard;
		if (card.balls === 0)
			hud.lower(
				i.bowling,
				p.name,
				p.bowl ? `${p.bowl.arm === "R" ? "Right" : "Left"}-arm ${STYLE_LABEL[p.bowl.style].toLowerCase()}` : "",
				[],
				3.6,
			);
		else hud.bowlerCard(i.bowling, card, 3.4);
	}

	private async overSummary() {
		const m = this.match;
		const i = m.current;
		const over = i.balls / 6;
		this.hud.score(m);
		if (over % 4 === 0) this.stage.stadium.crowd.startWave();
		this.lastOver = pickOverShot(this.dice, this.humanBats, this.lastOver);
		this.stage.camera.cut(this.overShot(this.lastOver));
		this.hud.lower(
			i.batting,
			`End of over ${over}`,
			`${TEAMS[i.batting].name} ${i.runs}/${i.wickets}`,
			[
				{ label: "This over", value: i.overRuns },
				{ label: "Run rate", value: m.runRate.toFixed(2) },
				...(m.runsNeeded !== undefined
					? [
							{ label: "Needed", value: m.runsNeeded },
							{ label: "Required rate", value: m.requiredRate?.toFixed(2) ?? "-" },
						]
					: [{ label: "Partnership", value: i.partnership.runs }]),
			],
			3.4,
		); // prettier-ignore
		this.hud.skippable(true);
		await this.beat(3.2);
		this.hud.clearLower();
		this.endSkip();
	}

	private overShot(which: OverShot): Shot {
		const [x, y, z] = this.gantry.E;
		if (which === "side")
			return shots.glide([x * 0.9, y + 4, z - 18], [x * 0.9, y + 3, z + 10], [0, 1, -4], [0, 1, 4], 34, 5);
		if (which === "stumps") {
			// At whichever end, and on whichever side of the stumps, nobody is standing.
			const [sx, sz] = this.clearest([0.6, -0.6], [-11.2, 11.2]);
			this.stage.world.setFocus(0, sz / 3, 14);
			const far: [number, number, number] = [0, 1, -sz / 5];
			return shots.glide([sx * 1.8, 0.45, sz * 1.12], [sx * 0.9, 0.4, sz * 1.11], far, far, 36, 5);
		}
		if (which === "low") return this.lowShot();
		const [[bx, by, bz], look] = this.stage.stadium.info.cameras.beauty;
		// The stands turn round with the bowling.
		const f = this.stage.farEnd ? -1 : 1;
		const at = (k: number): [number, number, number] => [bx * k * f, by * k, bz * k * f];
		return shots.glide(at(0.97), at(0.9), [look[0] * f, look[1], look[2] * f], [0, 2, 0], 44, 6);
	}
	/** From the rope behind the bowler, at head height. */
	private lowShot(): Shot {
		return shots.fixed([4.5, 1.7, -70], [0.4, 1.7, 0], 7.5);
	}

	// ---------------------------------------------------------------- one ball

	/** Put everyone in place for the next ball. */
	private setScene(bowler: Player, preview = false): BallScene {
		const { stage, match: m } = this;
		this.scene = undefined;
		const i = m.current;
		const striker = m.striker.player;
		const nonStriker = m.nonStriker.player;
		const side = sideOf(striker);
		const spin = isSpin(bowler.bowl as NonNullable<Player["bowl"]>);
		const arm = bowler.bowl?.arm === "L" ? -1 : 1;
		const preset = this.humanBowls ? this.preset : this.aiPreset;
		const spots = placeField(preset, m.maxOutside, side, spin);
		const up = keeperUp(bowler.bowl as NonNullable<Player["bowl"]>, m.inPowerplay);
		const keeperAt = keeperSpot(up, side);
		const fielders = makeFielders(TEAMS[i.bowling].players, bowler.id, spots, keeperAt);
		stage.wickets.striker.reset();
		stage.wickets.bowler.reset();
		stage.guides.hideAll();

		for (const f of fielders) {
			const a = stage.fielder(f.player.id);
			a.capOff(f.role === "bowler");
			if (f.role === "bowler") continue;
			const h = Math.atan2(-f.x, CREASE_Z - f.z);
			if (f.role === "keeper") {
				a.place(f.x, f.z, Math.PI);
				a.play("keep_crouch", { fade: 0 });
			} else {
				// Start a few paces deep and walk in with the bowler.
				const back = f.z > STUMPS_Z ? 0 : 2.4;
				a.place(f.x - Math.sin(h) * back, f.z - Math.cos(h) * back, h);
				a.loiter({ fade: 0 });
			}
		}
		const batActor = stage.batter(striker.id);
		batActor.place(-0.2 * side, STANCE_Z, Math.PI);
		batActor.play("bat_stance", { fade: 0 });
		const ns = stage.batter(nonStriker.id);
		ns.place(-1.45 * arm, -CREASE_Z - BackingUp.START, 0);
		ns.play("bat_idle", { fade: 0 });
		// Far enough across that the hat never hides a short ball on the stumps from the main camera.
		stage.umpires.main.place(-0.7 * arm, -13.1, 0);
		stage.umpires.main.play("ump_idle", { fade: 0 });
		stage.umpires.leg.place(-22 * side, 9.2, (Math.PI / 2) * side);
		stage.umpires.leg.play("ump_idle", { fade: 0 });

		// Work back from the release point to where the bowler starts.
		const clip = spin ? "bowl_spin" : "bowl_fast";
		const bowlerActor = stage.fielder(bowler.id);
		const info = bowlerActor.infoOf(clip);
		const rp = info.releasePoint as [number, number, number];
		const at = rootAt(info, info.events.release as number);
		const from = { x: 0.46 * arm, y: rp[1], z: -STUMPS_Z + releaseReach(spin) };
		const startX = from.x - (rp[0] + at.x) * arm * bowlerActor.width;
		const clipZ = from.z - (rp[2] + at.z) * bowlerActor.width;
		const approach = runUp(bowler);
		const runZ = clipZ - approach.length;
		bowlerActor.place(startX, runZ, 0);
		bowlerActor.play("idle", { fade: 0 });
		stage.ballHolder = bowlerActor;
		stage.ball.object.visible = true;
		stage.ball.clearTrail();
		// From the bowler's delivery stride to the slips.
		stage.world.setFocus(0, 4, 21);
		this.moment = { toRelease: 4, flight: 0 };
		if (!preview) this.hud.score(m);
		return {
			i,
			bowler,
			striker,
			nonStriker,
			side,
			spin,
			up,
			arm,
			fielders,
			spots,
			bowlerActor,
			batActor,
			keeper: stage.fielder((fielders[0] as Fielder).player.id),
			keeperAt,
			backing: new BackingUp(ns),
			runUp: approach,
			from,
			clip,
			startX,
			clipZ,
			runZ,
		};
	}

	/** The non-striker makes their own way back to the crease while everyone else gets on with things. */
	private wander(s: BallScene, after: number) {
		const { backing } = s;
		const { stage, clock } = this;
		let t = 0;
		clock
			.each((gdt) => {
				if (backing.ran || this.scene !== s || !/^bat_(walk|idle)$/.test(backing.actor.clip)) return true;
				if (stage.replayAt !== undefined) return;
				t += gdt;
				if (t < after) backing.wait(gdt);
				else backing.back(gdt);
			})
			.catch(() => {});
	}

	/** Where the main camera stands: over the bowling arm. */
	private mainAt(arm: number): [number, number, number] {
		const [x, y, z] = this.gantry.S;
		return [x * arm, y, z];
	}
	private playShotCamera({ side, arm }: BallScene): Shot {
		return this.humanBats && this.batCam === "batter"
			? shots.batter(side)
			: shots.end(this.mainAt(arm), () => this.moment, this.humanBats ? TIGHT.batting : TIGHT.watching);
	}

	private async ball(): Promise<RecordOutcome | undefined> {
		const { stage, hud, clock, match: m } = this;
		const bowler = (m.bowlerCard as BowlerCard).player;
		const s = this.setScene(bowler);
		clock.scale = 1;
		this.mood();
		this.ballsSeen++;
		let cam = this.batCam;
		// Aiming the ball needs a closer look at the pitch than the run-up does.
		stage.camera.cut(this.humanBowls ? shots.still(this.mainAt(s.arm)) : this.playShotCamera(s));

		const plan = await this.preBall(s);
		if (!plan) return undefined;
		this.scene = s;
		if (plan.noball) {
			// Overstep where everyone can see it.
			for (const k of ["clipZ", "runZ"] as const) s[k] += 0.4;
			s.from.z += 0.4;
			s.bowlerActor.group.position.z = s.runZ;
		}

		// ---- run-up
		stage.record();
		const b = s.bowlerActor;
		// Off the mark at half pace, up to full speed inside a second or so.
		const { speed, build } = s.runUp;
		const release = b.infoOf(s.clip).events.release as number;
		const total = (s.clipZ - s.runZ) / speed + build / 4 + release;
		const meter = s.spin ? METER.spin : METER.pace;
		const pin = () => clamp(1 - (total - t) / meter, 0, 1);
		const { trigger } = battingStyle(s.striker);
		b.play(s.spin ? "jog" : "bowl_run", { fade: 0.25 });
		let pressed: number | undefined;
		if (this.humanBowls) {
			this.onAction = (a) => {
				if (a === "ground" && t > 0.35) pressed ??= pin();
			};
		}
		for (const f of s.fielders)
			if (f.role === "field" && f.z <= STUMPS_Z) stage.fielder(f.player.id).play("walk", { fade: 0.4 });
		let t = 0;
		let released = false;
		// With nobody playing, some overs begin from the rope behind the bowler.
		let low = this.o.human === undefined && s.i.balls % 6 === 0 && this.dice.chance(0.5);
		if (low) stage.camera.cut(this.lowShot());
		else if (this.humanBowls) stage.camera.blend(this.playShotCamera(s));
		await clock.each((gdt) => {
			t += gdt;
			this.moment.toRelease = Math.max(0, total - t);
			if (low && total - t < 1.2) {
				low = false;
				stage.camera.cut(this.playShotCamera(s));
			}
			if (b.clip !== s.clip) {
				b.group.position.z += speed * Math.min(1, 0.5 + t / build / 2) * gdt;
				if (b.group.position.z >= s.clipZ) {
					b.group.position.z = s.clipZ;
					b.play(s.clip, { fade: 0.12, next: "bowl_follow_idle" });
				}
			} else if (b.time >= release) released = true;
			for (const f of s.fielders) {
				if (f.role !== "field") continue;
				const a = stage.fielder(f.player.id);
				if (f.z > STUMPS_Z) {
					// Behind the bat they wait where they are, and get down as the bowler gathers.
					if (t > total - 1.1 && a.clip !== "ready") a.play("ready", { fade: 0.4 });
					continue;
				}
				const k = clamp(1 - t / (total * 0.92), 0, 1) * 2.4;
				const h = a.heading;
				a.group.position.set(f.x - Math.sin(h) * k, 0, f.z - Math.cos(h) * k);
				if (k === 0) a.play("ready", { fade: 0.3 });
			}
			if (total - t < BACK_UP) s.backing.forward(gdt);
			if (t > total - trigger && s.batActor.clip === "bat_stance") s.batActor.play("bat_trigger", { fade: 0.15 });
			if (this.humanBowls) hud.meter(pressed ?? pin(), IDEAL);
			if (this.humanBats) this.showAim(s);
			if (cam !== this.batCam) {
				cam = this.batCam;
				stage.camera.cut(this.playShotCamera(s));
			}
			return released;
		});
		this.onAction = undefined;

		// ---- delivery
		if (this.humanBowls) {
			const p = pressed ?? 0;
			const off = Math.max(0, Math.abs(p - IDEAL) - 0.03);
			plan.release = pressed === undefined ? 0.35 : clamp(1 - off / 0.17, 0.05, 1);
			plan.noball = p > 0.955 || (p > 0.925 && this.rng.chance(0.5));
			hud.timing(
				plan.noball
					? "Overstepped"
					: plan.release > 0.95
						? "Perfect release"
						: pressed === undefined
							? "No release"
							: p < IDEAL
								? "Early"
								: "Late",
				plan.release > 0.95 && !plan.noball ? "perfect" : plan.release > 0.6 ? "good" : "bad",
			);
			this.clock.wait(0.7).then(
				() => hud.meter(undefined),
				() => {},
			);
		}
		const d = bowl(this.rng, s.bowler, plan, conditions(m, this.venue), s.from);
		stage.recorder.mark("release");
		hud.speed(d.kmh, d.variation.label);
		return this.flight(s, d);
	}

	/** Choose the ball. Returns undefined if the player asked to simulate instead. */
	private async preBall(s: BallScene): Promise<DeliveryPlan | undefined> {
		const { hud, stage, clock, match: m, rng } = this;
		const pitch = conditions(m, this.venue);
		if (!this.humanBowls) {
			const plan = aiPlan(rng, m, s.bowler, s.side, this.tune, pitch, s.from);
			if (this.humanBats) {
				if (this.ballsSeen <= 12)
					hud.hints([
						["aim", "Aim"],
						["ground", this.o.difficulty === "easy" ? "Hit when the ring turns green" : "Hit along the ground"],
						["loft", "Loft"],
						["defend", "Defend"],
						["run", "Run"],
						["back", "Send back"],
					]); // prettier-ignore
				else hud.hints(undefined);
				this.radar(s, true);
			}
			const end = clock.real + (this.humanBats ? 1.15 : 0.7);
			await clock.each(() => {
				if (this.humanBats) this.showAim(s);
				return clock.real > end || this.simTo !== undefined;
			});
			return this.simTo ? undefined : plan;
		}

		const menu = variationsFor(s.bowler.bowl as NonNullable<Player["bowl"]>);
		let go = false;
		const draw = () => hud.bowlMenu(menu, this.variation, this.preset);
		draw();
		if (this.ballsSeen <= 10)
			hud.hints([
				["aim", "Move the landing spot"],
				["ground", "Start the run-up"],
				["ground", "Press again on the gold band"],
			]);
		else hud.hints(undefined);
		this.radar(s, true);
		this.onAction = (a) => {
			if (a.startsWith("pick")) {
				const k = Number(a.slice(4)) - 1;
				if (k < menu.length) this.variation = k;
				draw();
			} else if (a === "next" || a === "prev") {
				this.variation = (this.variation + (a === "next" ? 1 : menu.length - 1)) % menu.length;
				draw();
			} else if (a === "field") {
				const order: FieldPreset[] = ["attack", "balanced", "defend"];
				this.preset = order[(order.indexOf(this.preset) + 1) % 3] as FieldPreset;
				Object.assign(s, this.setScene(s.bowler));
				this.radar(s, true);
				draw();
			} else if (a === "ground" || a === "loft") go = true;
		};
		await clock.each((_, dt) => {
			const aim = this.worldAim();
			this.marker.x = clamp(this.marker.x + aim.x * dt * 1.5, -1.2, 1.2);
			this.marker.z = clamp(this.marker.z + aim.z * dt * 5, CREASE_Z - 10.5, CREASE_Z + 0.3);
			const plan = this.humanPlan(menu[this.variation]?.id ?? "stock");
			stage.guides.showCue(this.marker, 0xffb42e, 1.15);
			const at = expectedLine(s.bowler, plan, pitch, s.from);
			stage.guides.showLine(this.marker, { x: at.x, z: CREASE_Z - 0.55 });
			return go || this.simTo !== undefined;
		});
		this.onAction = undefined;
		stage.guides.hideAll();
		hud.bowlMenu(undefined);
		hud.hints(undefined);
		return this.simTo ? undefined : this.humanPlan(menu[this.variation]?.id ?? "stock");
	}
	private humanPlan(variation: DeliveryPlan["variation"]): DeliveryPlan {
		return { variation, target: { ...this.marker }, release: 1, noball: false, effort: 0.3 };
	}

	/** Aim input turned from screen directions into the ground plane. */
	private worldAim(): { x: number; z: number; on: boolean } {
		const a = this.input.aim();
		const e = this.stage.world.camera.matrixWorld.elements;
		const fl = Math.hypot(e[8] as number, e[10] as number) || 1;
		const rl = Math.hypot(e[0] as number, e[2] as number) || 1;
		return {
			x: (a.x * (e[0] as number)) / rl - (a.y * (e[8] as number)) / fl,
			z: (a.x * (e[2] as number)) / rl - (a.y * (e[10] as number)) / fl,
			on: Math.hypot(a.x, a.y) > 0.3,
		};
	}
	private showAim(s: BallScene) {
		const a = this.worldAim();
		const at = { x: 0, z: STANCE_Z - 0.2 };
		this.stage.guides.showAim(at, a.on ? Math.atan2(a.x, a.z) : Math.PI, a.on);
		this.radar(s, true, a.on ? Math.atan2(a.x, a.z) : undefined);
	}
	private radar(s: BallScene, on: boolean, aim?: number, ball?: { x: number; z: number }) {
		if (this.input.touch) return;
		this.hud.drawRadar(
			on ? { fielders: s.fielders, aim, ball, flip: this.humanBats && this.batCam === "batter" } : undefined,
		);
	}

	/** Bat meets ball, or does not. */
	private async flight(s: BallScene, d: Delivery): Promise<RecordOutcome> {
		const { stage, hud, clock, match: m, rng, audio } = this;
		const scale = this.humanBats ? this.tune.ballTime : 0.86;
		clock.scale = scale;
		const wide = isWide(d, s.side);
		const settled = settledness(m.striker.balls);
		const path = this.extend(d, s.keeperAt.z);
		const drawn = stage.ball.position.clone();
		const offset = drawn.sub(V(s.from));
		stage.ballHolder = undefined;
		stage.ball.spin = s.spin ? 60 : 38;
		stage.ball.clearTrail();

		const lead = SWING * scale;
		const ideal = d.atBat.t - lead;
		let contact: Contact | undefined;
		let meets = d.atBat.t;
		let hitAt = V(d.atBat.p);
		let nudge = new THREE.Vector3();
		let swingStart = 0;
		let swingEnd = 1;
		let nudged = 0;
		let swingFrom = 0;
		/** Share of the stroke spent waiting for the ball with the bat up. */
		let swingHold = 0;
		let swingContact = 0;
		const step = new THREE.Vector3();
		let t = 0;

		const decide = (intent: ShotIntent, timing: number, window: number) => {
			contact = playShot(rng, d, intent, timing, { batter: s.striker, side: s.side, window, settled });
			const a = s.batActor;
			const info = a.infoOf(contact.shot);
			const cp0 = info.contactPoint as [number, number, number];
			const when = info.events.contact as number;
			const at0 = rootAt(info, when);
			// Meet the ball at the depth this stroke is played, not at one fixed plane.
			const reach0 = (cp0[2] + at0.z) * a.width;
			const z0 = clamp(STANCE_Z - reach0, CREASE_Z - 1.05, CREASE_Z + 0.35);
			let k = path.findIndex((p) => p.z >= z0);
			if (k < 0) k = path.length - 1;
			hitAt = V(path[k] as Vec3);
			const hit = contact.v !== undefined || contact.playedOn;
			const line = a.clipLine(hitAt, Math.PI);
			const blend = hit ? a.blendFor(contact.shot, line, hitAt.y) : undefined;
			const cp = contactAt(info, blend);
			const at = rootAt(info, when, undefined, blend);
			if (blend) {
				const z = clamp(STANCE_Z - (cp[2] + at.z) * a.width, CREASE_Z - 1.05, CREASE_Z + 0.35);
				k = path.findIndex((p) => p.z >= z);
				if (k < 0) k = path.length - 1;
				hitAt = V(path[k] as Vec3);
			}
			meets = k / 480;
			const remaining = Math.max(0.03, hit ? meets - t : lead);
			// Some wait at the top of the backlift, then come down faster. The bat still arrives when it was going to.
			const hold = Math.min(battingStyle(s.striker).hold * scale, remaining * 0.35);
			const down = remaining - hold;
			// A late stroke shortens the backlift. Keep the downswing near the
			// captured tempo rather than fast-forwarding the entire body.
			swingContact = when;
			swingFrom = Math.max(0, when - down * clamp(0.3 / down, 0.85, 1.55));
			swingHold = hold / remaining;
			at.sub(rootAt(info, swingFrom, undefined, blend));
			a.play(contact.shot, {
				from: swingFrom,
				fade: Math.min(0.13, remaining * 0.52),
				speed: (when - swingFrom) / down,
				stroke: hit ? { height: hitAt.y, line: a.clipLine(hitAt, Math.PI), step } : undefined,
				until: when,
				through: hit && big(contact) ? THROUGH[contact.shot] : undefined,
				next: "bat_idle",
			});
			const root = a.group.position;
			const want = a.toWorld([cp[0] + at.x, 0, cp[2] + at.z], Math.PI, { x: 0, z: 0 });
			nudge = new THREE.Vector3(
				clamp(hitAt.x - want.x - root.x, -0.5, 0.5),
				0,
				clamp(hitAt.z - want.z - root.z, -0.3, 0.3),
			);
			if (contact.shot === "leave") nudge.set(0, 0, 0);
			// Down the pitch to a spinner and beaten: that takes them out of their ground.
			else if (!hit && s.spin && CHARGE.test(contact.shot)) nudge.z = -0.45;
			swingStart = t;
			swingEnd = t + remaining;
			nudged = 0;
			if (contact.shot !== "leave") audio.sfx("whoosh", 0.35);
		};

		if (this.humanBats) {
			this.onAction = (a) => {
				if (contact || (a !== "ground" && a !== "loft" && a !== "defend")) return;
				const timing = (t - ideal) / scale;
				decide(this.humanIntent(a, d, s), timing, this.tune.window);
				this.feedback(contact as unknown as Contact);
			};
		}
		const ai = this.humanBats ? undefined : aiShot(rng, d, m, s.side, wide, s.spots);
		const aiOff = ai ? aiTiming(rng, d, s.striker, settled, this.tune, ai.kind === "loft") : 0;
		const aiAt = ideal + clamp(aiOff, -0.12, 0.1) * scale;

		const showSpot = this.humanBats && this.o.difficulty !== "hard" && d.pitched;
		const cued = this.humanBats && this.o.difficulty === "easy";
		const spread = timingSpread({ batter: s.striker, window: this.tune.window, settled });
		let bounced = false;
		let keeperReady = false;
		const place = (time: number) => {
			const k = Math.min(path.length - 1, Math.max(0, Math.round(time * 480)));
			const p = path[k] as Vec3;
			offset.multiplyScalar(0.7);
			stage.ball.position.set(p.x + offset.x, p.y + offset.y, p.z + offset.z);
		};
		const common = () => {
			if (d.pitched && !bounced && t >= d.pitched.t) {
				bounced = true;
				audio.sfx("bounce", 0.7);
				stage.recorder.mark("bounce");
			}
			if (contact && swingContact > 0) {
				const u = clamp((t - swingStart) / (swingEnd - swingStart), 0, 1);
				s.batActor.sync(swingFrom + (swingContact - swingFrom) * Math.max(0, (u - swingHold) / (1 - swingHold)));
				// Complete the step before impact so the front foot can take the weight.
				// Match the 70 ms lead-foot plant in the drive and loft clips.
				// Use clip time so changes to the game clock keep the foot still.
				const plant = /^(drive_|loft_)/.test(s.batActor.clip)
					? Math.max(0.55, 1 - 0.07 / (swingContact - swingFrom))
					: 0.88;
				const k = smoothstep(0, plant, u);
				step.copy(nudge).multiplyScalar(k);
				s.batActor.group.position.addScaledVector(nudge, k - nudged);
				nudged = k;
				if (u >= 1) swingContact = 0;
			}
		};
		await clock.each((gdt) => {
			t += gdt;
			if (cued) {
				// Stays up past the bounce, and holds the colour the shot was played on.
				if (!contact) stage.guides.showCue(d.pitched ?? d.atBat.p, ...CUES[timingCue((t - ideal) / scale, spread)]);
			} else if (showSpot && d.pitched && t < d.pitched.t) stage.guides.showMarker(d.pitched, 0xff4d3d);
			else stage.guides.showMarker(undefined);
			if (this.humanBats) {
				this.showAim(s);
				if (!contact && t > ideal + 0.2 * scale) decide({ kind: "leave", angle: 0 }, 0, 1);
			} else if (!contact && t >= aiAt) decide(ai as ShotIntent, aiOff, 1);
			this.moment.flight = clamp(t / meets, 0, 1);
			s.backing.forward(gdt);
			place(contact?.v || contact?.playedOn ? Math.min(t, meets) : t);
			common();
			return contact !== undefined && t >= meets;
		});
		this.onAction = undefined;
		stage.guides.hideAll();
		hud.hints(undefined);
		stage.recorder.mark("contact");
		// When the bat gets there, which is not when the ball does if the stroke was mistimed.
		stage.recorder.mark("swing", swingEnd - t);
		const c = contact as unknown as Contact;

		if (c.v) return this.livePlay(s, d, c, hitAt);
		this.radar(s, false);
		return this.missed(s, d, c, wide, path, t, () => {
			place(t);
			common();
			if (!keeperReady) keeperReady = true;
		});
	}

	/** Continue the delivery past the bat to the keeper's gloves. */
	private extend(d: Delivery, keeperZ: number): Vec3[] {
		const path = d.path.slice();
		const last = path.at(-1) as Vec3;
		const prev = path.at(-2) as Vec3;
		const b = newBall(last, { x: (last.x - prev.x) * 480, y: (last.y - prev.y) * 480, z: (last.z - prev.z) * 480 });
		while (b.p.z < keeperZ - 0.6 && path.length < 2400) {
			stepAir(b, 1 / 480);
			if (b.p.y < BALL_R) {
				b.p.y = BALL_R;
				b.v.y = Math.abs(b.v.y) * 0.45;
			}
			path.push({ ...b.p });
		}
		return path;
	}

	private humanIntent(a: "ground" | "loft" | "defend", d: Delivery, s: BallScene): ShotIntent {
		const aim = this.worldAim();
		const ball = readBall(d, s.side);
		if (a === "defend") return { kind: "defend", angle: ball.x > 0.1 ? 18 : -12 };
		if (aim.on) return steer(a, (Math.atan2(aim.x * s.side, -aim.z) * 180) / Math.PI, ball, s.fielders, s.side);
		// No direction held: play the natural stroke for the ball.
		const options = a === "loft" ? [0, -38, 40, -70, 88] : [0, 38, -30, -62, 80, 125];
		const angle = options.reduce((best, x) => {
			const fits = (v: number) => suitability(chooseShot({ kind: a, angle: v }, ball), ball);
			return fits(x) > fits(best) + 0.04 ? x : best;
		});
		return steer(a, angle, ball, s.fielders, s.side);
	}
	private feedback(c: Contact) {
		const late = c.timing > 0;
		if (c.quality === "perfect") this.hud.timing("Perfect", "perfect");
		else if (c.quality === "good")
			this.hud.timing(Math.abs(c.timing) < 0.03 ? "Good" : late ? "Good, a touch late" : "Good, a touch early", "good");
		else if (Math.abs(c.timing) > 0.05) this.hud.timing(late ? "Late" : "Early", "bad");
		else this.hud.timing("Wrong shot for that ball", "bad");
	}

	// ---------------------------------------------------------------- ball in play

	/** `loose` is a ball that came off the pads or got past the keeper instead of off the bat. */
	private async livePlay(
		s: BallScene,
		d: Delivery,
		c: Contact,
		at: THREE.Vector3,
		loose?: { off: Extras; v: Vec3; past?: Fielder },
	): Promise<RecordOutcome> {
		const { stage, hud, clock, match: m, rng, audio } = this;
		const extra = d.noball ? ("noball" as const) : undefined;
		const human = this.humanBats;
		// Start everyone from where the picture has them.
		for (const f of s.fielders) {
			const p = stage.fielder(f.player.id).group.position;
			f.x = p.x;
			f.z = p.z;
		}
		const play = new Play({
			rng,
			from: { x: at.x, y: Math.max(at.y, BALL_R + 0.02), z: at.z },
			v: loose?.v ?? (c.v as Vec3),
			fielders: s.fielders,
			past: loose?.past,
			noCatch: loose !== undefined,
			catchNotOut: !m.canBeOut("caught", extra),
			autoRun: human ? (this.o.autoRun ? 0.3 : undefined) : aiRunMargin(rng, m, loose !== undefined),
			slips: this.slips * slippery(m, this.venue),
		});
		const live = new LivePlay(stage, play, s.striker, s.nonStriker, s.bowler.id, stage.ball.position, s.backing);
		const speed = Math.hypot(c.v?.x ?? 0, c.v?.z ?? 0);
		const nick = !loose && c.quality === "edge" ? nickAppeal(c) : undefined;
		if (!loose && c.quality !== "miss" && c.quality !== "leave") {
			s.batActor.reactToImpact({ quality: c.quality, exitVelocity: c.v as Vec3, incomingKmh: d.kmh, height: at.y });
		}
		if (loose) audio.sfx("pad", loose.off === "legbye" ? 1 : 0.4);
		else if (nick) audio.sfx("bat_edge", 1 - 0.6 * nick.doubt);
		else if (speed > 21) audio.sfx("bat_hard", clamp(speed / 34, 0.55, 1));
		else audio.sfx("bat_soft", 0.8);
		if (!loose && speed > 26 && c.quality !== "mistimed") stage.camera.shake(0.35);
		if (human && !loose)
			this.input.rumble(
				clamp(speed / 40, 0.1, 0.9),
				c.quality === "perfect" ? 0.8 : 0.3,
				c.quality === "perfect" ? 140 : 80,
			);

		const land = live.landing();
		const behindBatter = human && this.batCam === "batter";
		const ballAt = () => stage.ball.position;
		const near = () => {
			const f = play.interceptor;
			if (!f || (play.interceptAt ?? 99) - play.t > 1.6) return undefined;
			// Once it is on its way in, there is nothing to see back there.
			if (play.thrown || (play.holder && play.holder !== f)) return undefined;
			return new THREE.Vector3(f.x, 1, f.z);
		};
		const main = this.mainAt(s.arm);
		const [cx, cy, cz] = main;
		// Someone running needs to see a little more around the ball, a little sooner.
		const follow = shots.follow(main, ballAt, near, human ? 18 : 15);
		if (behindBatter && land.z > 6) stage.camera.cut(follow);
		else if (behindBatter) stage.camera.blend(shots.follow([1.4 * s.side, 4.6, 21], ballAt, near));
		else stage.camera.blend(follow, human ? 0.12 : 0.2);
		// The main camera sees the whole ball, unless it is hit straight over it. Those are met at the rope.
		let overhead = !behindBatter && Math.hypot(land.x - cx, land.z - cz) < 24;

		if (human) {
			this.onAction = (a) => {
				if (a === "run") play.call();
				if (a === "back") play.sendBack();
			};
			if (this.ballsSeen <= 12)
				hud.hints([
					["run", "Run"],
					["back", "Send back"],
				]);
		}
		if (c.elevation > 24 && speed > 20) this.excite(0.55, 3);

		let spiller: Player | undefined;
		/** Taken right down by the turf: the hands, where, and whether it had bounced just before. */
		let low: { by: Actor; at: THREE.Vector3; height: number; bounced: boolean } | undefined;
		let bounces = 0;
		let bouncedAt = 0;
		await clock.each((gdt, dt) => {
			clock.scale = damp(clock.scale, 1, 9, dt);
			if (overhead) {
				const { x, y, z } = stage.ball.position;
				const gap = Math.hypot(x - cx, z - cz);
				if (gap < 32 || (y - cy) / gap > 0.45) {
					stage.camera.cut(shots.follow(this.ropeSide(land), ballAt, near));
					overhead = false;
				}
			}
			for (const e of live.update(gdt)) {
				if (e.type === "drop") spiller = e.fielder.player;
				if (e.type === "bounce") {
					bounces++;
					bouncedAt = play.t;
				}
				if (e.type === "catch" || e.type === "grab") {
					const height = e.fielder.plan?.height ?? 1;
					const bounced = e.type === "grab";
					const claim = bounces === 1 && play.t - bouncedAt < 0.1 && height < 0.25 && c.elevation > 3;
					if (bounced ? claim : height < 0.35) {
						low = { by: stage.fielder(e.fielder.player.id), at: stage.ball.position.clone(), height, bounced };
						stage.recorder.mark("moment");
					}
				}
				this.onPlayEvent(e, play, s, c, loose?.off);
			}
			const p = stage.ball.position;
			stage.world.setFocus(clamp(p.x, -74, 74), clamp(p.z, -76, 76), 16);
			this.radar(s, true, undefined, p);
			audio.footsteps(play.running ? 0.8 : play.interceptor && play.interceptor.speed > 4 ? 0.35 : 0);
			return play.dead;
		});
		this.onAction = undefined;
		audio.footsteps(0);
		live.settle();
		hud.hints(undefined);
		this.radar(s, false);

		this.wander(s, 0);

		const result = scorePlay(play, loose ? undefined : c, d, loose?.off);
		if (nick?.doubt && play.caught?.role === "keeper") {
			const catcher = play.caught.player;
			const { out, checked } = await this.decide(s, nick);
			return out
				? this.finishBall(s, result, { contact: c, delivery: d, edgeBehind: true, catcher, checked })
				: this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d, beaten: true });
		}
		let checked = false;
		const { race } = play;
		// Not if they were good enough for another run after it.
		const lately = stage.recorder.duration - (stage.recorder.at("bails") ?? 0) < 2.2;
		const close = low as typeof low | undefined;
		// Fewer of those that are out, or a check would give the answer away.
		const upstairs =
			race && race.spare > -CHECK.short && race.spare < CHECK.home && (race.spare >= 0 || this.dice.chance(0.6));
		if (race && lately && !result.boundary && upstairs) {
			const { who, end } = race;
			const batter = stage.batter((who === "striker" ? s.striker : s.nonStriker).id);
			checked = await this.thirdUmpire(s, "Run out", !!play.runout, [
				this.frameByFrame(() => this.alongCrease(batter.group.position.x, end, -0.15), "bails"),
			]);
		} else if (
			close &&
			(close.bounced
				? m.canBeOut("caught", d.noball ? "noball" : undefined) &&
					!result.runs &&
					!result.wicket &&
					this.dice.chance(0.5)
				: result.wicket?.how === "caught" && this.dice.chance((0.36 - close.height) * 9))
		) {
			const { by, at: hands, bounced } = close;
			const facing = Math.atan2(-hands.x, STANCE_Z - hands.z);
			const shot = () => this.fromRope(() => hands, facing, 1.5, [1.1, -1.1, 0.7, -0.7, 1.5, -1.5], [by], 0.1);
			checked = await this.thirdUmpire(s, "Clean catch", !bounced, [this.frameByFrame(shot, "moment")]);
		}
		// Named once the ball is dead, so the card never hides the scramble.
		if (spiller && !result.boundary && !result.wicket) hud.event("Dropped", spiller.name, "plain", s.i.bowling);
		else if (result.overthrow && !play.boundary && !result.wicket && result.runs)
			hud.event("Overthrow", result.runs === 1 ? "One run" : `${result.runs} runs`, "plain", s.i.batting);
		return this.finishBall(s, result, {
			contact: c,
			delivery: d,
			dropped: play.dropped,
			edgeBehind: play.caught?.role === "keeper",
			catcher: play.caught?.player,
			thrower: play.runout?.fielder.player,
			land,
			checked,
		});
	}

	/** A camera in front of the boards, a little way round the rope from where the ball will come down. */
	private ropeSide(land: Vec3): [number, number, number] {
		const a = Math.atan2(land.z / ROPE_Z, land.x / ROPE_X) + 0.4 * (land.x > 0 ? 1 : -1);
		return [Math.cos(a) * (ROPE_X + 3), 1.7, Math.sin(a) * (ROPE_Z + 3)];
	}

	private onPlayEvent(e: PlayEvent, play: Play, s: BallScene, c: Contact, off?: Extras) {
		const { audio, stage, hud } = this;
		const pan = clamp(-stage.ball.position.x / 60, -0.7, 0.7);
		switch (e.type) {
			case "bounce":
				if (e.speed > 9) audio.sfx("bounce", 0.18, pan);
				break;
			case "grab":
				audio.sfx("catch", 0.45, pan);
				break;
			case "fumble":
				audio.sfx("catch", e.how === "juggle" ? 0.6 : 0.3, pan);
				if (e.how === "juggle") audio.sfx("ooh", 0.7);
				this.excite(e.how === "juggle" ? 0.6 : 0.35, 2);
				break;
			case "catch":
				audio.sfx("catch", 1, pan);
				stage.recorder.mark("moment");
				// Nobody celebrates a faint edge until the umpire has answered.
				if (e.fielder.role !== "keeper" || c.quality !== "edge" || !nickAppeal(c).doubt) this.cheer(s.i.bowling, 5);
				break;
			case "drop":
				audio.sfx("catch", 0.4, pan);
				audio.sfx("ooh", 1);
				audio.say("dropped", 3);
				if (this.humanBowls) this.input.rumble(0.5, 0.3, 180);
				stage.recorder.mark("moment");
				break;
			case "lob":
				audio.sfx("catch", 0.7, pan);
				audio.sfx("ooh", 0.9);
				stage.recorder.mark("lob");
				this.excite(0.8, 3);
				break;
			case "parry":
				audio.sfx("catch", 0.4, pan);
				audio.sfx("ooh", 0.8);
				stage.recorder.mark("moment");
				break;
			case "ropeMiss":
				audio.sfx("ooh", 0.6);
				break;
			case "overthrow":
				audio.sfx("ooh", 0.9);
				break;
			case "arrive": {
				const broken = () => {
					audio.sfx("stumps", 1);
					// The last time counts, should there be two.
					stage.recorder.marks.delete("bails");
					stage.recorder.mark("bails");
				};
				if (e.direct) {
					broken();
					break;
				}
				audio.sfx("catch", 0.5, pan);
				const at = bailsOff(play);
				if (at === undefined) break;
				const w = e.end === 1 ? stage.wickets.striker : stage.wickets.bowler;
				const due = this.clock.now + at - play.t;
				this.clock
					.each(() => this.clock.now >= due)
					.then(
						() => {
							w.sweep(e.end, 0.35);
							broken();
						},
						() => {},
					);
				break;
			}
			case "boundary": {
				stage.recorder.mark("moment");
				const six = e.runs === 6;
				const team = s.i.batting;
				const home = this.crowdFor(team);
				this.cheer(team, six ? 7 : 4.5, six ? 1 : 0.8);
				audio.sfx(six ? "roar" : "cheer", 0.5 + home * 0.5);
				// Nobody has much to add when the chase is already lost, or when it came off the edge.
				const lucky = !six && c.quality === "edge";
				const lost = (this.match.requiredRate ?? 0) > 15;
				// The calls all praise the shot, so there is nothing to say when there was not one.
				if (!off && !e.overthrow)
					audio.say(six ? "six" : lucky ? "edgefour" : "four", 2, {
						reply:
							lucky || lost ? undefined : remark(six ? 0.6 : 0.35, six ? "after_six" : "after_four", `runs_${team}`),
					});
				void audio.music(six ? "sting_six" : "sting_four");
				stage.stadium.flash(six ? "#ffb42e" : TEAMS[team].primary);
				if (six) stage.stadium.flames();
				drawScreens(stage, this.match, {
					text: six ? "SIX" : "FOUR",
					color: six ? "#ffb42e" : TEAMS[team].primary,
					ink: six ? "#07130d" : "#ffffff",
				});
				const what = e.overthrow
					? "Overthrows"
					: { bye: "Four byes", legbye: "Four leg byes", wide: "Five wides" }[off as Extras];
				hud.event(what ?? (six ? "Six" : "Four"), what ? "" : s.striker.name, six ? "six" : "four", team);
				if (six) stage.camera.shake(0.5);
				break;
			}
		}
	}
	/** From square of the wicket, level with the crease, on the side `x` is. `pan` is metres towards the stumps. */
	private alongCrease(x: number, end: 1 | -1, pan: number): Shot {
		return shots.fixed([x > 0 ? 8 : -8, 0.7, end * CREASE_Z], [0, 0.5, end * (CREASE_Z + pan)], 17);
	}
	/** So slowly past one moment that it all but stops there. */
	private frameByFrame(shot: () => Shot, mark: string): Angle {
		const at = (this.stage.recorder.at(mark) ?? 0) + 0.03;
		return {
			shot,
			from: at - 0.75,
			to: at + 0.3,
			rate: (t) => {
				const near = Math.abs(t - at);
				return near < 0.015 ? 0.02 : near < 0.14 ? 0.1 : 0.4;
			},
		};
	}
	/**
	 * Too close to call, so the umpire asks for the pictures while the scoreboard waits. They only show what has been
	 * decided already. False if nobody stayed to watch.
	 */
	private async thirdUmpire(s: BallScene, what: string, out: boolean, angles: Angle[]): Promise<boolean> {
		if (this.skipped) return false;
		const { stage, hud, audio } = this;
		const ump = stage.umpires.main;
		hud.skippable(true);
		await this.appeal(s);
		stage.recorder.stop();
		this.board("Decision pending");
		// They have stepped out to the side to see the line for themselves.
		ump.place(...this.clearest([-6, 6, -9, 9], [-11.5, -8.5]), 0);
		ump.play("ump_tv", { fade: 0, from: 0.15, next: "ump_idle" });
		stage.camera.cut(this.closeUp(ump, { span: 2.1, angle: 0.2 }));
		hud.lower(s.i.bowling, "Third umpire", `${what}?`, [], 2.4);
		audio.say("review", 3);
		await this.beat(2.1);
		await this.replay(s.i.bowling, angles, "Third umpire");
		// Everyone in the ground is watching the big screen.
		stage.camera.cut(shots.glide([-14, 4, -8], [-13, 4, -7.4], [79, 14, 53], [79, 14, 53], 15, 3));
		await this.beat(0.8);
		this.board(out ? "Out" : "Not out");
		await this.beat(1);
		ump.play(out ? "ump_out" : "ump_notout", { fade: 0, next: "ump_idle" });
		stage.camera.cut(this.closeUp(ump, { span: 1.9, angle: 0.2 }));
		if (!out) {
			hud.event("Not out", what === "Clean catch" ? "It bounced first" : "Just in time", "plain", s.i.batting);
			audio.sfx("ooh", 0.8);
		}
		await this.beat(out ? 0.9 : 1.6);
		return true;
	}
	/** What the big screens say while a decision is being checked. */
	private board(text: "Decision pending" | "Out" | "Not out") {
		const color = { "Decision pending": "#07130d", Out: "#c92a1c", "Not out": "#2f8f5b" }[text];
		drawScreens(this.stage, this.match, { text: text.toUpperCase(), color, ink: "#ffffff" });
	}
	/** The keeper goes up, and those around the bat with them. */
	private async appeal(s: BallScene) {
		const { stage, clock } = this;
		const focus = stage.umpires.main.headPosition();
		this.audio.sfx("appeal", 1);
		// Distance staggers the response without consuming match RNG or changing the decision clock.
		const calls = DOWN.test(s.keeper.clip) ? [] : [{ actor: s.keeper, delay: 0.055, speed: 1.04 }];
		for (const f of s.fielders) {
			const distance = Math.hypot(f.x, f.z - STUMPS_Z);
			const actor = stage.fielder(f.player.id);
			if (f.role === "field" && distance < 26 && !DOWN.test(actor.clip))
				calls.push({ actor, delay: 0.09 + distance * 0.009, speed: 1.01 - distance * 0.004 });
		}
		const start = clock.real;
		await clock.each(() => {
			const elapsed = clock.real - start;
			for (let i = calls.length - 1; i >= 0; i--) {
				const { actor, delay, speed } = calls[i];
				if (elapsed < delay) continue;
				actor.play("appeal", { fade: 0.22, speed, focus });
				calls.splice(i, 1);
			}
			return elapsed >= 0.5;
		});
	}

	/** A good moment for one side. */
	private cheer(team: TeamId, seconds: number, scale = 1) {
		this.excite(this.crowdFor(team) * scale, seconds);
		this.stage.stadium.crowd.favour(team === crowdSides(this.o.venue, this.match.sides)[0], seconds);
	}
	/** The home crowd roars louder for its own side. */
	private crowdFor(team: TeamId) {
		const home = VENUES[this.o.venue].home;
		if (!this.match.sides.includes(home)) return 0.8;
		return team === home ? 1 : 0.55;
	}

	/** The ball beat the bat. */
	private async missed(
		s: BallScene,
		d: Delivery,
		c: Contact,
		wide: boolean,
		path: Vec3[],
		t0: number,
		move: () => void,
	): Promise<RecordOutcome> {
		const { stage, clock, match: m, rng, audio } = this;
		const extra = d.noball ? ("noball" as const) : undefined;
		let how: Miss = c.playedOn ? "playedOn" : resolveMiss(rng, d, c.shot, s.side, s.up);
		if (how === "stumped" && (!m.canBeOut("stumped", extra) || !s.up)) how = "keeper";
		this.wander(s, 0.9);
		let t = t0;
		const zAt = (z: number) =>
			Math.max(
				0,
				path.findIndex((p) => p.z >= z),
			) / 480;
		const step = (until: number) =>
			clock.each((gdt) => {
				t += gdt;
				const k = Math.min(path.length - 1, Math.round(t * 480));
				const p = path[k] as Vec3;
				stage.ball.position.set(p.x, p.y, p.z);
				return t >= until;
			});
		move();

		if (how === "bowled" || how === "playedOn") {
			const end = path[Math.round(zAt(STUMPS_Z - 0.04) * 480)] as Vec3;
			if (how === "playedOn") {
				audio.sfx("bat_edge", 0.9);
				s.batActor.reactToImpact({
					quality: "edge",
					exitVelocity: { x: 0, y: -2, z: 6 },
					incomingKmh: d.kmh,
					height: stage.ball.position.y,
				});
				// Bend the last metre on to the stumps.
				const k0 = Math.round(t * 480);
				const k1 = Math.round(zAt(STUMPS_Z - 0.04) * 480);
				const dx = this.rng.range(-0.08, 0.08) - end.x;
				for (let k = k0; k <= k1; k++) {
					const p = path[k] as Vec3;
					const f = (k - k0) / Math.max(1, k1 - k0);
					path[k] = { x: p.x + dx * f, y: p.y + (0.35 - end.y) * f, z: p.z };
				}
			}
			// Let go just short of the stumps, at the speed it is really moving, and let physics break them.
			await step(zAt(STUMPS_Z - 0.3));
			const k = Math.min(path.length - 2, Math.round(t * 480));
			const [a, b] = [path[k - 1] as Vec3, path[k] as Vec3];
			stage.freeBall({ x: (b.x - a.x) * 480, y: (b.y - a.y) * 480, z: (b.z - a.z) * 480 });
			const wicket = stage.wickets.striker;
			const by = clock.now + 0.07;
			await clock.each(() => wicket.broken || clock.now > by);
			// Only a feather on a bail: make sure of it.
			if (!wicket.broken) wicket.sweep(1, clamp(d.kmh / 140, 0.5, 1));
			stage.recorder.mark("moment");
			audio.sfx("stumps", 1);
			stage.camera.shake(0.6);
			if (m.canBeOut("bowled", extra)) {
				s.batActor.play("bat_bowled", { fade: 0.2 });
				this.cheer(s.i.bowling, 6);
				await clock.wait(0.55);
				return this.finishBall(
					s,
					{ runs: 0, extra, wicket: { how: "bowled", who: "striker" } },
					{ contact: c, delivery: d },
				);
			}
			audio.sfx("ooh", 0.9);
			await clock.wait(0.9);
			return this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d });
		}

		if (how === "pads") {
			await step(Math.min(t + 0.05, zAt(STANCE_Z - 0.15)));
			const p = stage.ball.position.clone();
			s.batActor.reactToImpact({
				quality: "mistimed",
				exitVelocity: { x: 0, y: 0.8, z: -1.4 },
				incomingKmh: d.kmh,
				height: p.y,
				padHit: true,
			});
			const offered = c.shot !== "leave";
			const check = lbwCheck(d, s.side, offered);
			const appeal = m.canBeOut("lbw", extra) ? lbwAppeal(rng, c, check) : undefined;
			// Leg byes need a shot, and nobody runs while the umpire is being asked.
			if (offered && !appeal) {
				clock.scale = 1;
				return this.livePlay(s, d, c, p, { off: "legbye", v: offPads(rng, d, s.side) });
			}
			audio.sfx("pad", 1);
			stage.recorder.mark("moment");
			// Whatever it does off the pad, it does not break the wicket.
			stage.arena.guard(1, true);
			stage.freeBall({ x: rng.gauss() * 1.2, y: 0.8, z: -1.4 });
			clock.scale = 1;
			return this.lbw(s, d, c, path, p.z, appeal);
		}

		// Through to the keeper.
		const keeper = s.keeper;
		const target = path.at(-1) as Vec3;
		const clip =
			target.y < 0.24 ? "pickup_still" : target.y < 0.57 ? "catch_low" : target.y > 1.25 ? "catch_high" : "keep_take";
		const { point: reach, time: grab } = keeper.grabPose(clip, target.y);
		const arrive = zAt(s.keeperAt.z - reach.z * keeper.width) || (path.length - 1) / 480;
		const point = V(path[Math.round(arrive * 480)] as Vec3);
		const start = keeper.group.position.clone();
		const shuffle = point.clone().sub(keeper.toWorld(reach.toArray())).setY(0).clampLength(0, 1.6);
		const began = t;
		const lead = Math.max(0.02, arrive - t);
		const gloves = s.fielders[0] as Fielder;
		const past = how === "keeper" && rng.chance(byeChance(d, gloves.player.field, s.up));
		// Even if the foot gets back in time, the keeper may have the bails off to ask.
		const asks =
			how === "keeper" &&
			!past &&
			s.up &&
			CHARGE.test(c.shot) &&
			!wide &&
			m.canBeOut("stumped", extra) &&
			this.dice.chance(0.6);
		const tight = asks || (how === "stumped" && this.dice.chance(0.55));
		// The back foot has to be where the decision says it is when the bails come off.
		const foot = CREASE_Z + (asks ? 0.2 : tight ? -0.17 : -0.35);
		const drag = (dt: number) => {
			if (!asks && how !== "stumped") return;
			const by = foot - s.batActor.backFoot(1, asks);
			if (asks || by < 0) s.batActor.group.position.z += clamp(by * (1 - Math.exp(-14 * dt)), -2.4 * dt, 2.4 * dt);
		};
		keeper.play(clip, {
			from: Math.max(0, grab - lead),
			fade: Math.min(0.15, lead / 2),
			travel: false,
			receive: { point, grab },
		});
		await clock.each((gdt, dt) => {
			t += gdt;
			clock.scale = damp(clock.scale, 1, 3, dt);
			const p = path[Math.min(path.length - 1, Math.round(t * 480))] as Vec3;
			keeper.group.position.copy(start).addScaledVector(shuffle, smoothstep(began, arrive, t));
			drag(gdt);
			keeper.sync(clamp(grab + t - arrive, 0, grab));
			stage.ball.position.set(p.x, p.y, p.z);
			if (t >= arrive && !past) stage.ballHolder = keeper;
			return t >= arrive;
		});
		if (past) {
			const at = stage.ball.position.clone();
			return this.livePlay(s, d, c, at, { off: wide ? "wide" : "bye", v: pastKeeper(rng, d), past: gloves });
		}
		audio.sfx("catch", 0.7);
		clock.scale = 1;

		if (asks || how === "stumped") {
			// Straight from the gloves to the bails: the clip opens with a gather they have already made.
			const off = keeper.infoOf("keep_stump").events.break as number;
			keeper.play("keep_stump", { from: off - STUMPING, fade: 0.1, travel: false });
			await clock.each((gdt) => {
				drag(gdt);
				return keeper.clip !== "keep_stump" || keeper.time >= off;
			});
			stage.recorder.mark("moment");
			stage.wickets.striker.sweep(-1, 0.35);
			audio.sfx("stumps", 0.9);
			this.cheer(s.i.bowling, asks ? 2 : 6);
			await clock.wait(0.5);
			const side = -s.side;
			const checked =
				tight &&
				(await this.thirdUmpire(s, "Stumped", !asks, [
					this.frameByFrame(() => this.alongCrease(side, 1, 0.4), "moment"),
				]));
			const by = (s.fielders[0] as Fielder).player.short;
			return this.finishBall(
				s,
				{ runs: 0, extra, wicket: asks ? undefined : { how: "stumped", who: "striker", fielder: by } },
				{ contact: c, delivery: d, checked },
			);
		}
		if (wide) {
			await clock.wait(0.35);
			return this.finishBall(s, { runs: 0, extra: extra ?? "wide" }, { contact: c, delivery: d });
		}
		const shout = m.canBeOut("caught", extra) ? missAppeal(rng, c) : undefined;
		if (shout) {
			const { out, checked } = await this.decide(s, shout);
			const catcher = gloves.player;
			const wicket = { how: "caught", who: "striker", fielder: catcher.short } as const;
			return out
				? this.finishBall(
						s,
						{ runs: 0, extra, wicket },
						{ contact: c, delivery: d, edgeBehind: true, catcher, checked },
					)
				: this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d, beaten: true });
		}
		const close = c.shot !== "leave" && c.error < 2.6;
		if (close) {
			audio.sfx("ooh", 0.8);
			audio.say("beaten", 1, { chance: 0.6 });
		}
		await clock.wait(0.7);
		return this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d, beaten: close });
	}

	/** Struck on the pads, whether or not anyone appeals. */
	private async lbw(
		s: BallScene,
		d: Delivery,
		c: Contact,
		path: Vec3[],
		impactZ: number,
		appeal?: Appeal,
	): Promise<RecordOutcome> {
		const extra = d.noball ? ("noball" as const) : undefined;
		if (!appeal) {
			await this.clock.wait(0.8);
			return this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d });
		}
		const { out, checked } = await this.decide(s, appeal, path, impactZ);
		return this.finishBall(
			s,
			{ runs: 0, extra, wicket: out ? { how: "lbw", who: "striker" } : undefined },
			{ contact: c, delivery: d, checked },
		);
	}

	/** The umpire answers an appeal, and the side that did not like it may ask again. `path` and `impactZ` are for an lbw. */
	private async decide(s: BallScene, a: Appeal, path: Vec3[] = [], impactZ = 0) {
		const { stage, clock, rng, audio } = this;
		const ump = stage.umpires.main;
		s.bowlerActor.play("appeal_turn", { fade: 0.16, focus: ump.headPosition() });
		await this.appeal(s);
		stage.camera.cut(this.closeUp(s.bowlerActor, { span: 2.7, angle: 0.3, drop: 0.6, heading: Math.PI }));
		await clock.wait(1.3);
		const given = rng.chance(a.given);
		stage.camera.cut(this.closeUp(ump, { span: 1.9, angle: 0.2 }));
		await clock.wait(0.6);
		// Everything a replay needs is on the recording by now.
		stage.recorder.stop();
		if (given) {
			ump.play("ump_out", { fade: 0.25, next: "ump_idle" });
			this.cheer(s.i.bowling, 4);
		} else {
			ump.play("ump_notout", { fade: 0.25, next: "ump_idle" });
			audio.sfx("ooh", 0.7);
			audio.say("notout", 2);
		}
		await clock.wait(1.4);

		let out = given;
		const checked = await this.askReview(s, given, a);
		if (checked) {
			const side = given ? s.i.batting : s.i.bowling;
			const review = reviewed(a, given);
			out = review.out;
			const left = spendReview(this.reviews, side, review);
			if (side === this.o.human) this.o.watch?.review(review.overturned);
			await this.upstairs(s, side, a, review, left, path, impactZ);
		}
		return { out, checked };
	}

	/** Time for the side that did not get the decision to talk about it. Do they want another look? */
	private async askReview(s: BallScene, given: boolean, a: Appeal): Promise<boolean> {
		const { hud, clock, stage } = this;
		const side = given ? s.i.batting : s.i.bowling;
		const left = this.reviews[side];
		if (!left) return false;
		const human = this.o.human === side;
		const wants = !human && aiReviews(this.rng, this.match, a, given);
		// A computer side only stops to think when there is something in it.
		if (!human && !wants && a.doubt < 0.7) return false;
		const who = given
			? [s.batActor, stage.batter(s.nonStriker.id)]
			: [...new Set([s.bowlerActor, s.keeper, this.captain(s)])];
		stage.camera.cut(this.confer(who, [0, 1.6, -1.6], [4.5, 2, 6.5]));
		const takes = this.dice.range(2.4, wants ? 4.5 : 3);
		let t = 0;
		let answer: boolean | undefined;
		const step = (dt: number) => {
			t += dt;
			hud.countdown(side, REVIEW_TIME - t, left);
			return answer !== undefined || t >= (human ? REVIEW_TIME : takes) || this.simTo !== undefined;
		};
		if (human) {
			const ask = hud.review(
				side,
				given
					? `The umpire has given you out ${a.kind === "lbw" ? "leg before wicket" : "caught behind"}.`
					: "The umpire has turned the appeal down.",
				left,
			);
			void ask.answer.then((yes) => {
				answer = yes;
			});
			this.onAction = (a) => a === "review" && !clock.paused && ask.close(true);
			await clock.each((_, dt) => step(dt));
			this.onAction = undefined;
			if (answer === undefined) ask.close(false);
		} else {
			hud.skippable(true);
			await this.until(step);
		}
		hud.countdown(undefined);
		return answer ?? wants;
	}

	/** The third umpire goes through it: any bat, and for an lbw where it pitched, where it hit, and where it was going. */
	private async upstairs(
		s: BallScene,
		side: TeamId,
		a: Appeal,
		r: Review,
		left: number,
		path: Vec3[],
		impactZ: number,
	) {
		const { stage, hud, clock, audio } = this;
		const { recorder, guides } = stage;
		const ump = stage.umpires.main;
		this.board("Decision pending");
		hud.skippable(true);
		hud.lower(side, `${TEAMS[side].name} review`, `On-field decision: ${r.given ? "out" : "not out"}`, [], 2.4);
		audio.say("review", 3);
		ump.play("ump_tv", { fade: 0.25, next: "ump_idle" });
		stage.camera.cut(this.closeUp(ump, { span: 2.1, angle: 0.2 }));
		await this.beat(2.1);

		const live = this.skipped ? undefined : await this.edgeCheck(s, side, a, r, left);
		if (live && a.track) {
			const track = a.track;
			const main = this.mainAt(s.arm);
			// The main camera, stopped as the ball hits the pad, with its path so far drawn in.
			stage.replayAt = recorder.at("moment") ?? 0;
			recorder.pose(stage.replayAt);
			stage.camera.cut(shots.still(main));
			const impact = Math.max(
				4,
				path.findIndex((p) => p.z >= impactZ),
			);
			const stop = path.findIndex((p) => p.z >= STUMPS_Z);
			guides.showTrack(path.slice(0, stop), impact, track.wickets !== "missing");
			guides.revealTrack(0);
			const cap = (v: string) => v[0]?.toUpperCase() + v.slice(1);
			const tone = (v: string, good: string) => (v === good ? "r" : v === "umpire's call" ? "a" : "g");
			const rows: Parameters<Hud["drs"]>[0] = [
				{ label: "Pitching", value: cap(track.pitching), tone: track.pitching === "outside leg" ? "g" : "r" },
				{ label: "Impact", value: cap(track.impact), tone: track.live ? "r" : tone(track.impact, "in line") },
				{ label: "Wickets", value: cap(track.wickets), tone: tone(track.wickets, "hitting") },
			];
			hud.drs(rows);
			let k = 0;
			/** Draw the path on to `to`, half of it being up to the pad. */
			const draw = (to: number, seconds: number) =>
				this.until((dt) => {
					k = Math.min(to, k + (dt * 0.5) / seconds);
					guides.revealTrack(k);
					return k >= to;
				});
			await draw(0.5, 1.5);
			for (const n of [1, 2]) {
				hud.drs(rows, n);
				await this.beat(0.8);
			}

			// Everyone out of the way, and in from there to the stumps.
			live();
			hud.visible(false);
			const cast = [...stage.allActors.filter((a) => !a.hidden)];
			for (const a of cast) a.hidden = true;
			stage.ball.object.visible = false;
			const from = new THREE.Vector3(...main);
			const to = new THREE.Vector3(0.12, 1.05, 5.4);
			let fly = 0;
			stage.camera.cut(() => {
				const e = smoothstep(0, 1, fly);
				const pos = from.clone().lerp(to, e);
				const look = new THREE.Vector3(0, THREE.MathUtils.lerp(1.05, 0.45, e), THREE.MathUtils.lerp(4, 11, e));
				return { pos, look, fov: angleOf(THREE.MathUtils.lerp(5.4, 3, e), pos.distanceTo(look)), stiff: 1e5 };
			});
			await this.until((dt) => {
				fly = Math.min(1, fly + dt / 1.7);
				return fly >= 1;
			});
			await draw(1, 0.9);
			hud.drs(rows, 3);
			await this.beat(0.9);
			hud.drs(
				rows,
				3,
				r.out ? "Out" : "Not out",
				`${r.umpiresCall ? "Umpire's call. " : ""}${reviewsLeft(left)}`, // prettier-ignore
			);
			audio.sfx(r.out ? "roar" : "ooh", 0.9);
			audio.say(r.overturned ? "overturned" : "stands", 3);
			await this.beat(2.2);
			hud.drs(undefined);
			hud.wipe(side);
			await clock.wait(0.36);
			for (const a of cast) a.hidden = false;
			stage.ball.object.visible = true;
			guides.clearTrack();
			hud.visible(true);
		}
		this.board(r.out ? "Out" : "Not out");
		stage.camera.cut(this.closeUp(ump, { span: 1.9, angle: -0.2 }));
		hud.lower(side, r.out ? "Out" : "Not out", reviewsLeft(left), [], 2.5);
		if (r.overturned) {
			ump.play("ump_revoke", { fade: 0.15 });
			await this.beat(1.4);
		}
		ump.play(r.out ? "ump_out" : "ump_notout", { fade: 0.25, next: "ump_idle" });
		await this.beat(1.1);
		// The verdict stays up for anyone who skipped the rest.
		if (!this.skipped) hud.clearLower();
	}

	/**
	 * Past the bat on the longest lens, with the microphone in the stumps for company. If that settles it, everything is
	 * put back afterwards. If not, call what this returns to do so.
	 */
	private async edgeCheck(s: BallScene, side: TeamId, a: Appeal, r: Review, left: number) {
		const { stage, hud, clock, audio } = this;
		const { recorder, ball } = stage;
		const settled = a.kind === "behind" || a.sound === "edge";
		hud.wipe(side);
		await clock.wait(0.36);
		const live = this.rewind("Third umpire");
		const hit = settled ? this.besideBat(s, a.edge) : (recorder.at("contact") ?? 0);
		recorder.pose(hit);
		const { x, y, z } = ball.position;
		stage.replayAt = hit - 0.12;
		recorder.pose(stage.replayAt);
		stage.camera.cut(shots.fixed(this.mainAt(s.arm), settled ? [x, y, z] : [x * 0.5, 0.7, z], settled ? 0.8 : 1.5));
		await this.until((dt) => {
			const t = (stage.replayAt as number) + dt * 0.09;
			stage.replayAt = t;
			hud.sound(t - hit, a.sound);
			return t > hit + 0.12;
		});
		await this.beat(0.8);
		if (settled) {
			// Back to the moment that decided it.
			stage.replayAt = hit;
			hud.sound(0.12, a.sound, r.out ? "Out" : "Not out", reviewsLeft(left));
			audio.sfx(r.out ? "roar" : "ooh", 0.9);
			audio.say(r.overturned ? "overturned" : "stands", 3);
			await this.beat(2.2);
			hud.wipe(side);
			await clock.wait(0.36);
			live();
		}
		hud.sound(undefined);
		return settled ? undefined : live;
	}
	/**
	 * Put the edge of the bat against the ball in every replay, or a clear gap between them: the stroke was drawn before
	 * it was known how close it had to be. Returns when the ball is level with the bat.
	 */
	private besideBat({ batActor, side }: BallScene, touched: Appeal["edge"]): number {
		const { recorder, ball } = this.stage;
		const contact = recorder.at("contact") ?? 0;
		// A mistimed stroke comes through before the ball or after it, which no umpire would need to look at twice.
		const moved = { actor: batActor, by: new THREE.Vector3(), later: (recorder.at("swing") ?? contact) - contact };
		recorder.moved = moved;
		const space = BAT_WIDTH / 2 + BALL_R + (touched ? -0.004 : 0.035);
		let at = contact;
		let least = Number.POSITIVE_INFINITY;
		const by = new THREE.Vector3();
		const need = new THREE.Vector3();
		for (let t = contact - 0.08, end = contact + 0.06; t <= end; t += 1 / 480) {
			recorder.pose(t);
			const { across, down, off } = batActor.atBat(ball.position);
			// Across the bat is towards its outside edge for a right-hander. If it missed, take the edge it is nearer to, or the
			// outside one if it is in the middle.
			const missed = Math.abs(across) > 0.03 ? Math.sign(across) : side;
			const edge = touched ? (touched === "outside" ? side : -side) : missed;
			need.set(across - edge * space, down - clamp(down, ...BLADE), off);
			const far = need.length();
			if (far >= least) continue;
			[at, least] = [t, far];
			by.copy(batActor.fromBat(need)).multiplyScalar(far);
		}
		by.clampLength(0, 0.35);
		by.y = clamp(by.y, -0.12, 0.12);
		moved.by = by;
		return at;
	}

	// ---------------------------------------------------------------- after the ball

	private async finishBall(s: BallScene, r: BallResult, x: Detail): Promise<RecordOutcome> {
		const { stage, hud, clock, match: m, audio } = this;
		clock.scale = 1;
		hud.meter(undefined);
		const strikerCard = m.striker;
		const outCard = r.wicket?.who === "nonStriker" ? m.nonStriker : strikerCard;
		const bowlerCard = m.bowlerCard as BowlerCard;
		r.kmh ??= Math.round(x.delivery.kmh);
		const out = m.record(r);
		if (this.o.human) this.played++;
		this.o.watch?.ball(
			this.o.human
				? {
						match: m,
						result: r,
						outcome: out,
						delivery: x.delivery,
						contact: x.contact,
						batted: this.humanBats,
						striker: strikerCard,
						bowler: bowlerCard,
					}
				: undefined,
			m,
			this.reviews,
		);
		if (r.wicket) this.input.rumble(0.9, 0.6, 320);
		hud.score(m);
		const ump = stage.umpires.main;
		const when = occasion(m, r);

		const strip = pickStrip(m, r, this.quiet++);
		if (strip) this.quiet = 0;
		if (!r.wicket) hud.strip(strip);

		// Nobody mourns a run-out going for one more than was needed.
		if (r.wicket && when !== "won") await this.wicket(s, r, outCard, x, !!out.hatTrick, strip);
		else {
			drawScreens(stage, m);
			if (r.extra) {
				audio.say(r.extra === "wide" ? "wide" : "noball", 2);
				ump.play(r.extra === "wide" ? "ump_wide" : "ump_noball", { fade: 0.2, next: "ump_idle" });
				stage.camera.cut(this.closeUp(ump, { span: 2.2, angle: 0.25 }));
				hud.lower(
					s.i.batting,
					r.extra === "wide" ? "Wide" : "No-ball",
					r.extra === "wide"
						? `${r.runs ? `${r.runs + 1} runs` : "One run"}, ball to be bowled again`
						: "One run and a free hit",
					[],
					1.8,
				);
				await this.beat(1.6);
			} else if (r.boundary) {
				hud.skippable(true);
				const six = r.boundary === 6;
				const floored = when === "won" || when === "big" || (six && when === "routine");
				s.bowlerActor.play(when === "lost" ? "celebrate_fist" : floored ? "hands_on_head" : "disappoint", {
					fade: 0.35,
					next: "bowl_follow_idle",
				});
				// The replay only needs the shot. Leave the celebration out of its limited recording.
				stage.recorder.stop();
				hud.batterCard(s.i.batting, strikerCard, 3);
				if (when === "won") await this.victory(s);
				else {
					const ball = m.innings.reduce((n, i) => n + i.log.length, 0);
					const gestures = celebration(this.rng, when, six ? 6 : 4, {
						perfect: x.contact.quality === "perfect",
						milestone: !!out.milestone,
						last: this.savoured?.gestures,
						since: this.savoured && ball - this.savoured.ball,
					});
					if (gestures.length) this.savoured = { gestures, ball };
					// Let the ball reach the rope before the replay.
					else await this.beat(0.9);
					for (const g of gestures) await (g === "bat_punch" ? this.punchGloves(s) : this.savour(s, g));
				}
				if (six || this.dice.chance(0.45))
					await this.replay(s.i.batting, [this.slowly(() => this.replayShot(s, x.land), "contact", six ? 2.6 : 1.7)]);
				ump.play(six ? "ump_six" : "ump_four", { fade: 0, next: "ump_idle" });
				if (!this.skipped && (six || this.dice.chance(0.5))) {
					stage.camera.cut(this.closeUp(ump, { span: 2.7, angle: 0.22, drop: 0.35 }));
					await this.beat(1.7);
				} else if (this.dice.chance(0.5)) await this.cutaway(s, "boundary", 1.6);
			} else if (x.dropped) {
				s.bowlerActor.play("hands_on_head", { fade: 0.35, next: "bowl_follow_idle" });
				hud.skippable(true);
				await this.beat(1.7);
				await this.replay(s.i.bowling, [this.slowly(() => this.replayShot(s, x.land), "moment", 1)]);
			} else {
				if (r.byes && r.runs && !r.overthrow)
					hud.event(
						r.byes === "bye" ? "Byes" : "Leg byes",
						r.runs === 1 ? "One run" : `${r.runs} runs`,
						"plain",
						s.i.batting,
					);
				else if (r.runs === 1) audio.say("single", 0, { chance: 0.25 });
				else if (r.runs === 2) audio.say("two", 0, { chance: 0.4 });
				else if (r.runs === 3) audio.say("three", 0);
				else if (!r.runs && !x.beaten && x.contact.quality === "edge") audio.say("edge", 0, { chance: 0.8 });
				else if (!r.runs && !x.beaten) audio.say("dot", 0, { chance: 0.3 });
				if (r.runs >= 2) audio.sfx("applause", 0.5);
				if (this.dice.chance(x.beaten ? 0.5 : 0.28)) await this.cutaway(s, x.beaten ? "beaten" : "ball", 1.7);
				else await this.beat(0.65);
			}
			// The chase can also end with a scampered single or a wide.
			if (when === "won" && (r.extra || !r.boundary)) await this.victory(s);
		}
		if (out.milestone) await this.milestone(s, strikerCard, out.milestone);
		if (out.hatTrick) {
			hud.event("Hat-trick", s.bowler.name, "out");
			audio.sfx("roar", 1);
			audio.say("hattrick", 3);
			await this.beat(2.4);
		}
		stage.recorder.stop();
		if (!out.inningsComplete) this.syncBatters();
		drawScreens(stage, m);
		return out;
	}

	/** Whichever of these spots has the most room around it. */
	private clearest(xs: number[], zs: number[], ...skip: Actor[]): [number, number] {
		const others = this.stage.allActors.filter((a) => !skip.includes(a) && a.group.visible);
		const room = ([x, z]: [number, number]) =>
			Math.min(2.5, ...others.map(({ position: p }) => Math.hypot(p.x - x, p.z - z)));
		return zs
			.flatMap((z) => xs.map((x) => [x, z] as [number, number]))
			.reduce((best, at) => (room(at) > room(best) + 0.05 ? at : best));
	}

	/** The batter alone after a boundary: a celebration, or a slow walk when the match has gone. */
	private async savour(s: BallScene, clip: Solo) {
		const a = s.batActor;
		const x = 0.9 * s.side;
		const speed = a.infoOf(clip).speed;
		const angle = this.dice.range(0.25, 0.6) * s.side;
		a.place(...this.clearest([x, -x], [7.4, 4.6], a), Math.PI);
		this.lastCut = "striker";
		if (speed) {
			a.play(clip, { fade: 0, from: 0.1 });
			this.stage.camera.cut(this.closeUp(a, { span: this.dice.range(1.9, 2.2), angle }));
			const length = 2;
			let t = 0;
			this.clock
				.each((gdt) => {
					if (this.skipped || this.stage.replayAt !== undefined || a.clip !== clip) return true;
					t += gdt;
					a.group.position.z -= speed * gdt;
					if (t >= length) a.play("bat_idle", { fade: 0.35 });
					return t >= length;
				})
				.catch(() => {});
			await this.beat(length);
			return;
		}
		// The cut hides the join, so open on the first movement.
		const from = clip === "bat_leap" ? 0.3 : 0.1;
		a.play(clip, { fade: 0, from, next: "bat_idle" });
		this.stage.camera.cut(
			// Leave room above the helmet for the bat.
			clip === "bat_pump"
				? this.closeUp(a, { span: this.dice.range(1.8, 2.1), angle, drop: 0.25 })
				: this.closeUp(a, { span: 2.8, angle, drop: 0.1 }),
		);
		await this.beat(a.infoOf(clip).duration - from - (clip === "bat_pump" ? 0 : 0.5));
	}

	/** The winning runs: both batters let go together, then meet in the middle. */
	private async victory(s: BallScene) {
		const { stage, hud } = this;
		stage.recorder.stop();
		hud.skippable(true);
		this.cheer(s.i.batting, 8);
		const partner = stage.batter(s.nonStriker.id);
		const [x, z] = this.clearest([0, 2.4, -2.4], [5, 2.5], s.batActor, partner);
		// The striker's card covers the left of the picture.
		s.batActor.place(x - 0.95, z, Math.PI);
		partner.place(x + 0.95, z - 0.9, Math.PI);
		const last = this.savoured?.gestures;
		const [one, two] = winners(last);
		s.batActor.play(one, { fade: 0, from: 0.3, next: "bat_idle" });
		partner.play(two, { fade: 0, from: 0.1, next: "bat_idle" });
		const mid = new THREE.Vector3(x, 1.75, z - 0.5);
		stage.camera.cut(
			this.fromRope(() => mid, Math.PI, 3, [0.2, -0.2, 0.5, -0.5, 0.9, -0.9], [s.batActor, partner], 0.35),
		);
		await this.beat(2.5);
		if (!last?.includes("bat_punch")) await this.punchGloves(s);
	}

	/** The two batters walk up to each other in the middle and punch gloves. */
	private async punchGloves(s: BallScene) {
		if (this.skipped) return;
		const { stage } = this;
		const pair = [s.batActor, stage.batter(s.nonStriker.id)] as const;
		const [mx, mz] = this.clearest([0, 1.8, -1.8], [1, 4, -2.5], ...pair);
		pair.forEach((a, k) => {
			const heading = k ? 0 : Math.PI;
			const info = a.infoOf("bat_punch");
			const p = info.touchPoint as [number, number, number];
			const root = rootAt(info, info.events.touch as number);
			const to = a.toWorld([p[0] + root.x, p[1], p[2] + root.z], heading, { x: 0, z: 0 });
			a.place(mx - to.x, mz - to.z, heading);
		});
		// Once both are in place, each can look at the other.
		pair.forEach((a, k) => {
			a.play("bat_punch", { fade: 0, next: "bat_idle", focus: pair[1 - k]?.headPosition() });
		});
		const mid = new THREE.Vector3(mx, 1.75, mz);
		stage.camera.cut(
			this.fromRope(() => mid, Math.PI / 2, 2.5, [0.15, Math.PI - 0.15, -0.3, Math.PI + 0.3], pair, 0.45),
		);
		await this.beat(2.4);
	}

	private replayShot(s: BallScene, land?: Vec3): Shot {
		const { ball } = this.stage;
		const x = 5.2 * s.side;
		if (land && land.z < -20)
			return shots.fixed([1.6 * s.side, 1.5, -3.5], () => s.batActor.group.position.clone().setY(1.05), 16, true);
		return this.dice.chance(0.5)
			? shots.fixed([x, 1.1, 4.4], () => s.batActor.group.position.clone().setY(1.05), 25, true)
			: shots.follow(
					[-1.8 * s.side, 2.1, 15.5],
					() => ball.position.clone().lerp(s.batActor.group.position.clone().setY(1.1), 0.72),
					undefined,
					4.2,
				);
	}

	/** A moment in the recording, slowest right on it. */
	private slowly(shot: () => Shot, mark: string, after: number, pace = 1): Angle {
		const { recorder } = this.stage;
		const at = recorder.at(mark) ?? recorder.at("contact") ?? 0;
		return {
			shot,
			from: at - (mark === "contact" ? 0.75 : 0.9),
			to: at + after,
			rate: (t) => {
				const near = Math.abs(t - at);
				return pace * (near < 0.22 ? 0.16 : near < 0.6 ? 0.34 : 0.62);
			},
		};
	}
	/** The ball from hand to bat on the longest lens at the bowler's end, then the batter's face. */
	private endOn(s: BallScene): Angle {
		const { stage } = this;
		const { recorder } = stage;
		const contact = recorder.at("contact") ?? 0;
		// Stay on the ball until it reaches the pads or stumps.
		const moment = recorder.at("moment") ?? contact;
		const leave = moment - contact < 0.5 ? moment : contact;
		return {
			shot: () =>
				shots.endOn(
					this.mainAt(s.arm),
					() => stage.ball.position,
					this.face(s.batActor),
					() => (stage.replayAt ?? 0) - leave,
				),
			from: (recorder.at("release") ?? contact - 0.6) - 0.18,
			to: leave + 0.85,
			rate: () => 0.37,
		};
	}

	/** Hand the stage over to the recording. Call what this returns to put the live picture back as it was. */
	private rewind(label?: string): () => void {
		const { stage, hud } = this;
		const { recorder, ballHolder } = stage;
		recorder.stop();
		const live = recorder.save();
		stage.ballHolder = undefined;
		stage.ball.streak = false;
		hud.visible(false);
		hud.replay(true, label);
		hud.clearLower();
		return () => {
			stage.replayAt = undefined;
			recorder.restore(live);
			stage.ballHolder = ballHolder;
			stage.ball.streak = true;
			hud.replay(false);
			hud.visible(true);
		};
	}

	/** Slow motion from one angle after another, between two wipes. */
	private async replay(team: TeamId, angles: Angle[], label?: string) {
		const { stage, hud, clock } = this;
		const { recorder } = stage;
		if (this.skipped || recorder.at("contact") === undefined) return;
		recorder.stop();
		hud.wipe(team);
		await clock.wait(0.36);
		const live = this.rewind(label);
		for (const { shot, from, to, rate } of angles) {
			if (this.skipped) break;
			const end = Math.min(recorder.duration, to);
			stage.replayAt = Math.max(0, from);
			recorder.pose(stage.replayAt);
			stage.camera.cut(shot());
			await this.until((dt) => {
				const t = stage.replayAt as number;
				stage.replayAt = t + dt * rate(t);
				const p = s2(stage);
				stage.world.setFocus(p.x, p.z, 12);
				return stage.replayAt >= end;
			});
		}
		hud.wipe(team);
		await clock.wait(0.36);
		live();
	}

	/**
	 * Whoever took the wicket, and the nearest of their team-mates with them. A big one has them all sprinting after the
	 * hero. Most bring everyone in for high fives, and some are worth no more than a clap. Returns the way the hero goes.
	 */
	private celebrate(hero: Actor, kind: Joy): number {
		const { stage, clock } = this;
		const at = hero.group.position;
		const deep = Math.hypot(at.x, at.z) > 24;
		// Flat out on the grass after a dive: they come to the catcher, who gets up in their own time.
		let lying = DOWN.test(hero.clip) && !hero.done;
		const down = lying;
		const away = down
			? hero.heading
			: deep
				? Math.atan2(-at.x, -at.z)
				: Math.atan2(at.x > 0.2 ? 1 : at.x < -0.2 ? -1 : this.dice.pick([-1, 1]), 0.35);
		const roar = this.dice.pick(
			kind === "sprint" ? ["celebrate_roar", "celebrate_jump"] : ["celebrate_fist", "celebrate_roar", "celebrate_fist"],
		);
		const others = stage.fieldingSide
			.filter((a) => a !== hero)
			.sort((a, b) => a.group.position.distanceTo(at) - b.group.position.distanceTo(at));
		const mates = others.slice(0, kind === "clap" ? 3 : 6);
		others.slice(mates.length).forEach((a, k) => {
			if (!DOWN.test(a.clip)) a.play(k % 3 ? "clap" : "celebrate_fist", { fade: 0.4, next: "clap" });
		});
		const { run, top } = { clap: { run: 0, top: 0 }, five: { run: 1.1, top: 3.4 }, sprint: { run: 2.3, top: 5.8 } }[
			kind
		];
		let t = 0;
		let up = 0;
		let pace = 0;
		clock
			.each((gdt) => {
				if (stage.replayAt !== undefined) return true;
				t += gdt;
				let moving = t < 2;
				if (lying) {
					moving = true;
					if (hero.done || !DOWN.test(hero.clip)) {
						lying = false;
						hero.play(roar, { fade: 0.35, travel: false, next: "celebrate_fist" });
					}
				} else if (!down) {
					up += gdt;
					hero.heading += clamp(wrapAngle(away - hero.heading), -5 * gdt, 5 * gdt);
					if (up > 0.25 && up < run) {
						pace = damp(pace, top, 4, gdt);
						hero.play(kind === "sprint" ? "sprint" : "celebrate_run", { fade: 0.22 });
					} else {
						pace = damp(pace, 0, 5, gdt);
						if (up > 0.25 && pace < 2.4 && !/^celebrate_(roar|jump|fist)$/.test(hero.clip))
							hero.play(roar, { fade: 0.25, travel: false, next: "celebrate_fist" });
					}
				}
				at.x += Math.sin(hero.heading) * pace * gdt;
				at.z += Math.cos(hero.heading) * pace * gdt;
				const near = down ? 1.6 : 1.2;
				mates.forEach((a, k) => {
					const p = a.group.position;
					// Fan out in front of the hero, leaving a gap for the camera.
					const ring = away + (k - (mates.length - 1) / 2) * 0.72 + Math.PI;
					const gx = at.x + Math.sin(ring) * near;
					const gz = at.z + Math.cos(ring) * near;
					const d = Math.hypot(gx - p.x, gz - p.z);
					if (d > 0.35) {
						moving = true;
						const to = d > 1.5 ? Math.atan2(gx - p.x, gz - p.z) : Math.atan2(at.x - p.x, at.z - p.z);
						a.heading += clamp(wrapAngle(to - a.heading), -7 * gdt, 7 * gdt);
						if (t < 0.3 + k * 0.12) return;
						const jog = kind === "clap" ? 2.6 : kind === "five" ? 4.6 : 6.4;
						a.play(kind === "clap" ? "jog" : k % 2 || kind === "sprint" ? "sprint" : "celebrate_run", { fade: 0.22 });
						const step = Math.min(d, Math.min(jog, 2.2 + d * 1.6) * gdt);
						p.x += ((gx - p.x) / d) * step;
						p.z += ((gz - p.z) / d) * step;
					} else if (/_run|sprint|jog/.test(a.clip))
						a.play((["high_five", "celebrate_fist", "clap"] as const)[k % 3] as string, { fade: 0.25, next: "clap" });
				});
				return !moving || this.skipped;
			})
			.catch(() => {});
		return away;
	}

	private async wicket(s: BallScene, r: BallResult, card: BatterCard, x: Detail, hatTrick: boolean, strip?: Strip) {
		const { stage, hud, audio, match: m, clock } = this;
		const how = r.wicket?.how;
		const team = s.i.bowling;
		hud.skippable(true);
		void audio.music("sting_wicket");
		audio.sfx("roar", 0.4 + this.crowdFor(team) * 0.6);
		audio.say(
			how === "caught"
				? x.edgeBehind
					? "caughtbehind"
					: "caught"
				: how === "runout"
					? "runout"
					: how === "bowled"
						? "bowled"
						: how === "lbw"
							? "lbw"
							: "stumped",
			3,
			{ reply: s.i.complete ? undefined : remark(0.6, "after_wicket", `blow_${s.i.batting}`) },
		);
		this.cheer(team, 6);
		stage.stadium.flash("#ff4d3d");
		drawScreens(stage, m, { text: "OUT", color: "#c92a1c", ink: "#ffffff" });
		const label =
			{ caught: "Caught", bowled: "Bowled", lbw: "Leg before", runout: "Run out", stumped: "Stumped" }[how as string] ??
			"";
		hud.event("Out", `${card.player.name}. ${label}`, "out");

		const hero =
			how === "caught" && x.catcher && x.catcher.role !== "wk" && !x.edgeBehind
				? stage.fielder(x.catcher.id)
				: x.thrower
					? stage.fielder(x.thrower.id)
					: s.bowlerActor;
		const away = this.celebrate(hero, joy(this.dice, m, { runs: card.runs, hatTrick, special: DOWN.test(hero.clip) }));
		if (hero !== s.bowlerActor && !/_run|sprint/.test(s.bowlerActor.clip))
			s.bowlerActor.play("celebrate_fist", { fade: 0.3, next: "clap" });
		await this.beat(0.25);
		// The taker on the run with everyone after them, the bowler, the stands, then the batter.
		stage.camera.cut(
			DOWN.test(hero.clip) && !hero.done
				? this.closeUp(hero, { span: 3, angle: 0.5, drop: -0.35, heading: away })
				: this.closeUp(hero, { span: 2.6, angle: 0.3, drop: 0.55, heading: away }),
		);
		await this.beat(2.1);
		stage.camera.cut(this.closeUp(s.bowlerActor, { span: 1.8, angle: 0.3 }));
		await this.beat(1.3);
		stage.camera.cut(this.crowdShot());
		await this.beat(1.4);
		const gone = stage.batter(card.player.id);
		// The focus runs on to the crowd as the wipe comes in.
		stage.camera.cut(shots.pullFocus(this.closeUp(gone, { span: 1.5, angle: 0.35 }), 1.25));
		this.lastCut = "striker";
		await this.beat(1.5);

		const end = stage.wickets.striker.broken ? 1 : -1;
		const second = () =>
			how === "caught" && x.catcher && !x.edgeBehind
				? this.closeUp(stage.fielder(x.catcher.id), { span: 3.2, angle: 0.4, drop: 0.5 })
				: how === "runout"
					? shots.fixed([7.5, 1.4, end * 9], [0, 0.6, end * 9.4], 34)
					: how === "bowled"
						? shots.fixed([0.95 * s.side, 0.75, 12.6], [0, 0.55, 9.4], 34)
						: shots.fixed([-1.4 * s.side, 1.25, 14.6], [0.1, 0.8, 8.6], 32);
		// A relay on the rope is worth seeing from the lob.
		const mark = how === "runout" ? "bails" : how === "caught" && stage.recorder.at("lob") ? "lob" : "moment";
		const last = this.slowly(second, mark, mark === "lob" ? 1.9 : 0.9, 1.35);
		const across = () => shots.fixed([-26, 5, end * 15], [0, 0.6, end * 9.4], 8);
		if (!x.checked)
			await this.replay(team, [how === "runout" ? this.slowly(across, mark, 0.6, 1.6) : this.endOn(s), last]);

		// The long walk.
		if (!this.skipped) {
			hud.strip(strip);
			gone.place(8, 6, Math.PI / 2);
			gone.play("bat_dejected", { fade: 0 });
			stage.camera.cut(shots.track(() => gone.group.position, [3.6, 1.3, 1.6], 30));
			hud.lower(
				s.i.batting,
				card.player.name,
				howOut(card),
				[
					{ label: "Runs", value: card.runs },
					{ label: "Balls", value: card.balls },
					{ label: "Fours", value: card.fours },
					{ label: "Sixes", value: card.sixes },
				],
				3.8,
			); // prettier-ignore
			clock
				.each((gdt) => {
					gone.group.position.x += gdt * 1.28;
					return this.skipped || gone.group.position.x > 20;
				})
				.catch(() => {});
			await this.beat(3.4);
		}
		hud.clearLower();
		const i = m.current;
		if (!i.complete) {
			this.syncBatters();
			const fresh = [m.striker, m.nonStriker].find((b) => b.balls === 0 && b.runs === 0 && b !== card);
			if (fresh) {
				const a = stage.batter(fresh.player.id);
				a.place(-14, 4, Math.PI / 2);
				a.play("walk", { fade: 0 });
				stage.camera.cut(shots.track(() => a.group.position, [3.4, 1.2, 1.3], 30));
				hud.lower(
					i.batting,
					fresh.player.name,
					`Number ${i.batters.indexOf(fresh) + 1}. ${fresh.player.hand === "R" ? "Right" : "Left"}-hand bat`,
					[],
					2.8,
				);
				clock
					.each((gdt) => {
						if (a.clip !== "walk") return true;
						a.group.position.x += gdt * 1.55;
						return this.skipped;
					})
					.catch(() => {});
				await this.beat(2.6);
				hud.clearLower();
			}
		}
	}

	private async milestone(s: BallScene, card: BatterCard, n: 50 | 100) {
		const { stage, hud, audio } = this;
		hud.skippable(true);
		const a = s.batActor;
		a.place(0.6, 6, Math.PI);
		a.play("bat_fifty", { fade: 0, next: "bat_idle" });
		audio.say(n === 50 ? "fifty" : "hundred", 3);
		audio.sfx("applause", 1);
		this.cheer(s.i.batting, 6);
		stage.camera.cut(this.closeUp(a, { span: 2.6, angle: 0.3, drop: 0.2 }));
		hud.batterCard(s.i.batting, card, 4.4);
		await this.beat(4.2);
		hud.clearLower();
	}

	private async inningsBreak() {
		const { stage, hud, audio, match: m } = this;
		const i = m.current;
		this.endSkip();
		const tied = m.innings.length % 2 === 0;
		void audio.music("theme", true);
		if (tied) audio.say("tie", 3);
		else audio.say("innings", 3);
		audio.sfx("applause", 0.9);
		stage.camera.cut(shots.glide([-60, 40, 40], [-20, 34, 66], [0, 4, 0], [0, 4, 0], 48, 30));
		hud.visible(false);
		const next = TEAMS[i.bowling];
		await hud.scorecard(m, {
			title: `${TEAMS[i.batting].name}`,
			button: tied ? "Play the super over" : "Start the chase",
			extra: tied
				? { label: "Scores are level", value: "one over each will decide it" }
				: { label: "Target", value: `${next.name} need ${i.runs + 1} from ${i.maxOvers} overs` },
		});
		void audio.music(undefined);
		hud.visible(true);
	}

	private async finish(result: MatchResult) {
		const { stage, hud, audio, match: m } = this;
		const w = result.winner as TeamId;
		this.o.watch?.finished(m, result, this.played);
		this.endSkip();
		void audio.music("sting_win");
		audio.say(`win_${w}`, 4);
		this.cheer(w, 14);
		audio.sfx("roar", 1);
		stage.stadium.flash(TEAMS[w].primary);
		stage.stadium.crowd.startWave();
		drawScreens(stage, m, { text: `${TEAMS[w].code} WIN`, color: TEAMS[w].primary, ink: "#ffffff" });
		hud.event(TEAMS[w].name, result.text, "plain", w);
		// The winners gather in the middle.
		stage.setFielding(w);
		stage.wickets.striker.reset();
		stage.wickets.bowler.reset();
		stage.ball.object.visible = false;
		stage.ballHolder = undefined;
		stage.fieldingSide.forEach((a, k, all) => {
			const r = (k / all.length) * Math.PI * 2;
			a.place(6 + Math.sin(r) * 2.1, Math.cos(r) * 2.1, r + Math.PI);
			a.play((["celebrate_jump", "celebrate_fist", "high_five"] as const)[k % 3] as string, {
				fade: 0,
				from: (k * 0.17) % 1,
				travel: false,
				next: k % 2 ? "clap" : "huddle",
			});
		});
		stage.world.setFocus(6, 0, 12);
		stage.camera.cut(shots.glide([15, 2.6, 9], [13, 1.7, -4], [6, 1.2, 0], [6, 1.25, 0], 36, 8));
		hud.skippable(true);
		await this.beat(7);
		this.endSkip();
		hud.visible(false);
		void audio.music("theme", true);
		stage.camera.cut(shots.glide([-60, 40, 40], [-20, 34, 66], [0, 4, 0], [0, 4, 0], 48, 40));
		await hud.scorecard(m, {
			title: result.text,
			button: "Main menu",
			extra: result.playerOfMatch && { label: "Player of the match", value: result.playerOfMatch.name },
		});
	}

	/** Name of the length the ball landed on, for tests and debugging. */
	static lengthOf(d: Delivery) {
		return d.pitched ? lengthName(d.pitched.z) : "fulltoss";
	}
}

const s2 = (stage: Stage) => {
	const p = stage.ball.position;
	return { x: clamp(p.x, -70, 70), z: clamp(p.z, -72, 72) };
};
