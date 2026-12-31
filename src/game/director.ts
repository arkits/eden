import * as THREE from "three";
import { type AudioDesk, matchTension } from "../audio/audio.ts";
import { about, type Line, versus } from "../audio/lines.ts";
import { clamp, damp, paced, Rng, smoothstep, type Vec3, wrapAngle } from "../core/math.ts";
import { approachSpeed, battingStyle, type RunUp, runUp, timeToRelease } from "../data/styles.ts";
import { isSpin, type Player, type Sides, STYLE_LABEL, TEAMS, type TeamId } from "../data/teams.ts";
import { crowdSides, VENUES, type Venue, type VenueId } from "../data/venues.ts";
import type { BallReport } from "../profile.ts";
import { type BowlingClip, bowlingClip, TAKE_OFF } from "../render/bowling.ts";
import { type Actor, contactAt, rootAt } from "../render/players.ts";
import { RATE } from "../render/replay.ts";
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
import { Analytics, exitSpeed, type Spot, type Trace } from "../sim/analytics.ts";
import { BALL_R, CREASE_Z, newBall, ROPE_X, ROPE_Z, STUMPS_Z, stepAir } from "../sim/ballistics.ts";
import {
	atFeet,
	type BallAtBat,
	byeChance,
	type Contact,
	chooseShot,
	type Footwork,
	inLine,
	LEAN,
	lbwCheck,
	offPads,
	pastKeeper,
	playShot,
	readBall,
	resolveMiss,
	type ShotIntent,
	type ShotName,
	STREET_PACE,
	steer,
	stride,
	suitability,
	type TimingCue,
	timingCue,
	timingSpread,
} from "../sim/batting.ts";
import { ALLEY, LANE } from "../sim/boundary.ts";
import { conditions, dew, slippery } from "../sim/conditions.ts";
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
import {
	type FieldPreset,
	keeperSpot,
	keeperUp,
	type Position,
	PRESETS,
	placeField,
	validateField,
} from "../sim/field.ts";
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
	ballText,
	type Innings,
	isBig,
	Match,
	type MatchResult,
	oversText,
	type RecordOutcome,
} from "../sim/rules.ts";
import { FLIGHT_RATE, flightPath } from "../sim/stats.ts";
import { DuckWalk } from "../ui/duck.ts";
import type { FieldEditor } from "../ui/fieldEditor.ts";
import { type Hud, howOut, reviewsLeft } from "../ui/hud.ts";
import { Backlift } from "./backlift.ts";
import {
	acrossFrom,
	crowding,
	type Framing,
	lens,
	type Moment,
	type Push,
	type Shot,
	shots,
	toRope,
} from "./camera.ts";
import {
	celebration,
	type Delight,
	delight,
	type Gesture,
	joy,
	occasion,
	type Solo,
	type WalkOff,
	walkOff,
	winners,
	winningHit,
} from "./celebration.ts";
import { Clock } from "./clock.ts";
import { type Cutaway, type OverShot, pickBusy, pickCutaway, pickOverShot } from "./cutaway.ts";
import { Feet } from "./footwork.ts";
import type { Action, Input } from "./input.ts";
import { DIVE_LEAD, KeeperTake, passes } from "./keeper.ts";
import type { Drill } from "./lesson.ts";
import { BackingUp, bailsOff, CLOSE_IN, DISMAY, DOWN, LivePlay } from "./liveplay.ts";
import { Opening, type Scene } from "./opening.ts";
import { standFor } from "./pairs.ts";
import { Farewell, Rejoicing, Triumph, Trudge } from "./rejoice.ts";
import { type Caption, type Clip, ReplayView, rampRate } from "./replayView.ts";
import { drawScreens } from "./scoreboard.ts";
import { Shuffle } from "./shuffle.ts";
import { STANCE_Z, type Stage } from "./stage.ts";
import { pickStrip, type Strip } from "./strips.ts";
import type { BallInfo } from "./tapes.ts";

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
	/** What the last button says, when the match does not lead back to the main menu. */
	leave?: string;
	/** A match picked up from a save, or one that starts part of the way through. */
	resume?: { match: Match; midOver: boolean; reviews: Reviews; analytics?: Analytics };
	/** Told about every ball and the result, for saves, records and achievements. */
	watch?: {
		ball(report: BallReport | undefined, match: Match, reviews: Reviews): void;
		review(won: boolean): void;
		finished(match: Match, result: MatchResult, played: number): void;
	};
}

/** Real seconds from pressing a shot button to the bat reaching the ball. */
const SWING = 0.3;
/** A ball on its way to an unmarked spot. */
const SPOT = 0x1e9bff;
/** The landing marker on easy says when to play. It also grows on "now", so it does not rely on colour alone. */
const CUES: Record<TimingCue, [color: number, size: number]> = {
	wait: [SPOT, 1],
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
/** Seconds before the ball is let go at which the keeper, the slips and those right by the bat get down. */
const SETTLE = { keeper: { pace: 1.75, spin: 2.4 }, slip: 1.1, close: { pace: 1.5, spin: 2.2 } };
/** Seconds from the ball reaching the keeper's gloves to the bails coming off. */
const STUMPING = 0.2;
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

export interface BallScene {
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
	/** The striker's bat before the swing. */
	lift: Backlift;
	/** Where the player has moved the striker across the crease, before the swing. */
	shuffle: Shuffle;
	/** Where the striker goes down/back the pitch before the stroke. */
	feet: Feet;
	/** Set once the keeper goes for the ball. */
	take?: KeeperTake;
	runUp: RunUp;
	from: Vec3;
	/** Bowler's root position when the delivery clip starts, and when the run-up starts. */
	clip: BowlingClip;
	startX: number;
	clipZ: number;
	runZ: number;
}
/** Now and then, one of these for the second commentator. */
const remark = (odds: number, ...lines: (Line | undefined)[]) => {
	const said = lines.filter((l) => l !== undefined);
	return Math.random() < odds ? said[Math.floor(Math.random() * said.length)] : undefined;
};
/** One look at a replay: the shot, the stretch of the recording it covers, and how fast that runs. */
interface Angle {
	/** Asked for once everyone is posed as they were at the start. */
	shot(): Shot;
	from: number;
	to: number;
	rate(t: number): number;
}
/** Where a replay can be filmed from, all of them low beside the rope. The chase whips round after the ball. */
type Place = "bowler" | "chase" | "keeper" | "side" | "catcher";
/** What is known about a ball besides its result. */
export interface Detail {
	contact: Contact;
	delivery: Delivery;
	dropped?: boolean;
	beaten?: boolean;
	/** Safe in the keeper's gloves. */
	toKeeper?: boolean;
	edgeBehind?: boolean;
	catcher?: Player;
	/** Whoever put a catch down. */
	dropper?: Player;
	/** Whoever threw the wicket down. */
	thrower?: Player;
	/** Whose stumps were thrown down. */
	end?: 1 | -1;
	/** The third umpire has been through it already, so it needs no other replay. */
	checked?: boolean;
	/** Where the stroke ended. */
	stop?: Spot;
	walls?: Spot[];
}
type Miss = "bowled" | "pads" | "keeper" | "stumped" | "playedOn";

/** Hit hard, off the middle or near it. */
const big = (c: Contact, alley: boolean) =>
	c.quality !== "edge" && Math.hypot(c.v?.x ?? 0, c.v?.y ?? 0, c.v?.z ?? 0) > 21 * (alley ? STREET_PACE : 1);

const V = (p: Vec3) => new THREE.Vector3(p.x, p.y, p.z);

/** Plays out a whole match: one long script on the clock, with the picture, sound and score kept together. */
export class Director {
	readonly clock = new Clock();
	readonly match: Match;
	readonly analytics: Analytics;
	readonly stage: Stage;
	protected readonly hud: Hud;
	protected readonly audio: AudioDesk;
	protected readonly input: Input;
	protected readonly o: MatchOptions;
	protected readonly rng: Rng;
	/** For the choice of pictures, which must never change how a seeded match plays out. */
	private readonly dice: Rng;
	private lastCut?: Cutaway;
	private lastOver?: OverShot;
	private lastPlace?: Place;
	private readonly unsubscribe: () => void;
	private readonly reviews: Reviews = {};
	private preset: FieldPreset = "balanced";
	/** A field set by hand, which stays until the innings is over: positions for a right-hander. */
	private ownField?: Position[];
	protected aiPreset: FieldPreset = "balanced";
	protected variation = 0;
	/** Optional guidance follows the actual marker, release meter and swing window. */
	protected drill?: Drill;
	private readonly marker = { x: 0.12, z: LENGTHS.good as number };
	protected batCam: "end" | "batter" = "end";
	protected skipped = false;
	private canSkip = false;
	private simTo?: "over" | "innings";
	protected ballsSeen = 0;
	/** Balls the player has taken part in, rather than simulated. */
	private played = 0;
	/** The last celebration and the delivery it followed, so that the next one differs and leaves a gap. */
	private savoured?: { gestures: Gesture[]; ball: number };
	/** How the last wicket was celebrated, so that the next one is not the same. */
	private delighted?: Delight;
	private walkedOff?: WalkOff;
	/** Deliveries since the last strip of numbers. */
	private quiet = 0;
	private midOver = false;
	/** The ball being bowled or just finished. */
	private scene?: BallScene;
	/** Open while the player goes back over earlier balls. */
	private view?: ReplayView;
	private onAction?: (a: Action) => void;
	/** Where the main camera is in its zoom. */
	private moment: Moment = { toRelease: 0 };
	onPause?: () => void;
	/** A recording could not be opened. */
	onLost?: (e: unknown) => void;
	/** Last camera shot of live play, restored after a replay. */
	private readonly ends: Record<"near" | "far", Record<"S" | "N" | "E" | "W", [number, number, number]>>;

	constructor(stage: Stage, hud: Hud, audio: AudioDesk, input: Input, o: MatchOptions, sides: Sides) {
		this.stage = stage;
		stage.arena.onKnock = (what, speed) => {
			// The stumps have their own sound, played by whoever knows how they were hit.
			if (what === "stumps") return;
			const loud = clamp(speed / 12, 0.08, 0.7);
			this.audio.sfx(what === "turf" ? "bounce" : "pad", what === "turf" ? loud * 0.5 : loud);
			if (what === "turf" && speed > 5) stage.fx.pitchBounce(stage.ball.position, speed, this.o.venue);
		};
		this.hud = hud;
		this.audio = audio;
		this.input = input;
		this.o = o;
		this.rng = new Rng(o.seed);
		this.dice = new Rng(o.seed);
		this.match = o.resume?.match ?? new Match(o.overs, ...sides);
		if (o.resume) this.midOver = o.resume.midOver;
		this.analytics = o.resume?.analytics ?? Analytics.restore(this.match);
		hud.analytics = this.analytics;
		hud.alley = this.alley;
		const c = stage.stadium.info.cameras;
		const [S, N] = c.end_S[2] < 0 ? [c.end_S, c.end_N] : [c.end_N, c.end_S];
		const [E, W] = c.side_E[0] > 0 ? [c.side_E, c.side_W] : [c.side_W, c.side_E];
		const turned = ([x, y, z]: [number, number, number]): [number, number, number] => [-x, y, -z];
		this.ends = { near: { S, N, E, W }, far: { S: turned(N), N: turned(S), E: turned(W), W: turned(E) } };
		stage.setEnd(false);
		stage.forget();
		stage.matters = (ball) => {
			const played = this.resultOf(ball);
			return !!played && isBig(played.result);
		};
		this.unsubscribe = input.on((a) => this.act(a));
	}

	// ---------------------------------------------------------------- plumbing

	/** Camera positions in the stands, S behind the bowler, for whichever end is bowling. */
	private get gantry() {
		return this.stage.farEnd ? this.ends.far : this.ends.near;
	}
	/** Whoever is on their way off. */
	private trudging?: Trudge;
	private get alley() {
		return this.o.venue === "gully" && !this.stage.inNets;
	}
	private get tune() {
		return DIFFICULTY[this.o.difficulty];
	}
	/** The ground at the time of day this match is really played. */
	private get venue(): Venue {
		return { ...VENUES[this.o.venue], time: this.stage.world.night ? "night" : "day" };
	}
	/** How the pitch and the ball are behaving for the next delivery. */
	protected get pitch() {
		return conditions(this.match, this.venue);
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

	protected act(a: Action) {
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
	/** Change how much the batters do by themselves, from the settings screen. */
	assist(a: Pick<MatchOptions, "autoRun">) {
		this.o.autoRun = a.autoRun;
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
		if (this.view) {
			// The crowd and the ball turn at the speed of the replay. Only the camera is live.
			const by = this.view.tick(step);
			this.stage.update(0, by);
			if (draw) this.stage.render(by, step);
		} else {
			this.stage.update(gdt, real);
			if (draw) this.stage.render(gdt, real || 0.0001);
		}
		this.audio.update(step, this.stage.mood);
	}

	/** There is a ball to look back at. */
	get replayable() {
		return this.stage.tapes.all.length > 0 || this.stage.last !== undefined;
	}
	/** Every ball there is a recording of, first to last. */
	private clips(): Clip[] {
		const { stage } = this;
		const { last } = stage;
		const back = stage.reel();
		return [
			...stage.tapes.all.map((tape) => ({ info: tape.info, open: () => stage.unpack(tape) })),
			...(last ? [{ info: last, open: async () => back }] : []),
		].map(({ info, open }) => ({ ...info, ...this.caption(info), open }));
	}
	private resultOf({ innings, ball }: BallInfo) {
		return this.match.innings[innings]?.log[ball];
	}
	/** What to call a ball in the list of replays. */
	protected caption(info: BallInfo): Caption {
		const i = this.match.innings[info.innings] as Innings;
		const played = this.resultOf(info);
		return {
			team: `${TEAMS[i.batting].code}${i.superOver ? " super over" : ""}`,
			over: `Over ${Math.floor(Number(info.number)) + 1}`,
			label: played?.label ?? "Now",
			number: info.number,
			title: played ? ballText(played.result) : "This ball",
			big: !!played && isBig(played.result),
		};
	}
	/** Let the player go back over the balls so far, from the latest one or with `all` from the first. The clock must be stopped. */
	async review(all = false) {
		const { stage, hud, input } = this;
		if (!this.replayable || this.view) return;
		const clips = this.clips();
		// While the bowler is still running in, the ball worth seeing is the one before.
		const { last } = stage;
		const early = last && !this.resultOf(last) && !stage.recorder.marks.has("contact");
		const at = all ? 0 : Math.max(0, clips.length - (early ? 2 : 1));
		let first: () => void;
		try {
			first = await (clips[at] as Clip).open();
		} catch (e) {
			return this.onLost?.(e);
		}
		this.view = new ReplayView({
			stage,
			root: hud.root,
			clips,
			at,
			first,
			all,
			lost: (e) => this.onLost?.(e),
			main: (arm) => this.mainAt(arm),
			// A stick moves around the controls instead.
			aim: () => (input.device === "keys" ? input.aim() : { x: 0, y: 0 }),
		});
		await this.view.closed;
		this.view = undefined;
	}
	/** The same from a scorecard, with whatever is going on behind it held still. */
	private get lookBack() {
		if (!this.replayable) return undefined;
		return async () => {
			this.clock.paused = true;
			await this.review(true);
			this.clock.paused = false;
		};
	}

	/** Hold for a moment. The player can skip ahead. */
	protected async beat(seconds: number, skippable = true) {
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
		const { ballsLeft, runsNeeded: needed } = m;
		const tension = matchTension({ ballsLeft, balls: i.maxOvers * 6, wicketsLeft: i.maxWickets - i.wickets, needed });
		this.audio.setTension(this.o.venue, tension);
	}
	private excite(level: number, seconds = 4) {
		this.stage.stadium.crowd.excite(level, seconds);
		this.audio.excite(level);
	}
	private face = (a: Actor) => () => a.headPosition();
	/** One player on a long lens from the boundary, `span` metres of them from top to bottom of the picture. */
	private closeUp(
		a: Actor,
		o: { span: number; angle: number; drop?: number; heading?: number; ahead?: readonly number[] },
	): Shot {
		// From the thighs up, with the head near the top, unless there is more to see.
		const { span, angle, drop = 0.27 * span, heading = a.heading, ahead } = o;
		// They may only just have been given something else to do. Look at where that puts their head.
		if (this.stage.replayAt === undefined) a.update(0);
		return this.fromRope(this.face(a), heading + angle, span, [a], drop, ahead);
	}
	/** The same for any point, from as near to the direction asked for as leaves `who` in the clear. */
	private fromRope(
		subject: () => THREE.Vector3,
		wanted: number,
		span: number,
		who: readonly Actor[],
		drop?: number,
		ahead?: readonly number[],
	) {
		const at = subject();
		this.stage.world.setFocus(at.x, at.z, 9);
		return shots.long(subject, this.sightline(at, wanted, (span * 16) / 9, who, ahead), span, drop);
	}
	/**
	 * A camera position beside the rope with a clear view of a spot, as near as possible to the direction asked for.
	 * `width` is how much of the spot's surroundings is in the picture, and `ahead` how many seconds from now to look for
	 * people running into it.
	 */
	private sightline(
		at: { x: number; z: number },
		wanted: number,
		width: number,
		who: readonly Actor[],
		ahead: readonly number[] = [0.8],
	): [number, number, number] {
		// Somebody on the move is in the way of where they are going too.
		const others = this.stage.allActors
			.filter((a) => !a.hidden && !who.includes(a))
			.flatMap(({ group: { position: p }, velocity: v }) =>
				v.lengthSq() > 0.25 ? [p, ...ahead.map((t) => ({ x: p.x + v.x * t, z: p.z + v.z * t }))] : [p],
			);
		let best = wanted;
		let least = Number.POSITIVE_INFINITY;
		for (let k = 0; k <= 24; k++) {
			const heading = wanted + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.09;
			const [x, z] = [Math.sin(heading), Math.cos(heading)];
			const far = toRope(at, heading, this.alley);
			// Keep to the side asked for, and far enough off for the background to blur.
			let cost = k * 0.03 + Math.max(0, 30 - far) * 0.05;
			for (const p of others) {
				const along = (p.x - at.x) * x + (p.z - at.z) * z;
				const off = Math.abs((p.x - at.x) * z - (p.z - at.z) * x);
				// The picture narrows towards the lens, while people stay as wide as they are.
				if (along < 0.2 || along > far + 1) continue;
				cost += Math.max(0, 1 - off / (0.4 + (width / 2) * (1 - along / far)));
				// Beside the subject is no harm. Right in front of it is.
				cost += 3 * Math.max(0, 1 - off / 0.6);
			}
			if (cost < least) [best, least] = [heading, cost];
		}
		const d = toRope(at, best, this.alley) - 0.5;
		return [at.x + Math.sin(best) * d, 0.9, at.z + Math.cos(best) * d];
	}
	/** People in the stands, wherever there are seats in every ground. */
	private crowdShot(): Shot {
		if (this.alley) return shots.laneCrowd(this.dice.pick([1, -1]));
		return shots.crowd(this.dice.pick([35, 55, 125, 145, 215, 235, 305, 325]), this.dice.pick([1, -1]));
	}

	/** Whoever the ball landed among: found from right across the ground, then zoomed in on. */
	private async stand(ball: Vec3) {
		if (this.skipped) return;
		const at = this.stage.stadium.crowd.supporter(ball);
		const far = Math.atan2(-at.x, -at.z);
		const pos = new THREE.Vector3(at.x + Math.sin(far) * 120, at.y * 0.5 + 5, at.z + Math.cos(far) * 120);
		this.stage.camera.cut(shots.crash(pos, at, 17, 4.6));
		await this.beat(2.6);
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
		if (who === "dugout") {
			const { at, from } = stage.stadium.sidelines.dugout(s.i.batting, stage.farEnd);
			const look = at.toArray();
			const [x, y, z] = from.toArray();
			// Drifting along the bench.
			const by = this.dice.pick([0.05, -0.05]);
			const [dx, dz] = [(at.z - z) * by, (x - at.x) * by];
			stage.camera.cut(shots.glide([x - dx, y, z - dz], [x + dx, y, z + dz], look, look, 32, 4));
			return this.beat(seconds + 0.4);
		}
		// Not the ones on the rope, who are looking away from every lens.
		const field = s.fielders
			.filter((f) => f.role === "field" && Math.hypot(f.x, f.z) < 50)
			.map((f) => stage.fielder(f.player.id))
			.filter((a) => a.costume === "fielder" && a !== stage.ballHolder);
		const ball = stage.ball.position;
		const nearest = field.reduce(
			(a, b) => (b.group.position.distanceTo(ball) < a.group.position.distanceTo(ball) ? b : a),
			field[0] ?? s.keeper,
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
		// Hold the striker in the bowler's gaze for the length of this cut.
		if (after === "beaten" && who === "bowler") {
			const b = s.bowlerActor;
			const focus = s.batActor.headPosition();
			// An unsuccessful appeal may have left them facing the umpire.
			b.heading = Math.atan2(focus.x - b.position.x, focus.z - b.position.z);
			b.play("bowl_stare", { fade: 0.2, travel: false, focus, next: "bowl_follow_idle" });
		}
		// After a ball that beat the bat they are still taking it in.
		const busy = after === "beaten" || actor === s.keeper ? undefined : pickBusy(this.dice, who);
		if (busy && actor) {
			const next = actor.costume === "batter" ? "bat_idle" : "idle";
			actor.play(busy.clip, { fade: 0, from: busy.from, next });
		}
		const angle = this.dice.range(0.2, 0.5) * this.dice.pick([1, -1]);
		if (actor) {
			const framing = busy?.framing ?? { span: this.dice.range(1, 1.2) };
			stage.camera.cut(this.closeUp(actor, { ...framing, angle }));
		} else stage.camera.cut(this.crowdShot());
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
		const shot = this.fromRope(() => mid, Math.PI + side, 1.5, who, 0.32);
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

	protected newInnings() {
		const i = this.match.current;
		this.stage.setFielding(i.bowling);
		this.syncBatters();
		this.hud.score(this.match);
		drawScreens(this.stage, this.match);
		Object.assign(this.reviews, freshReviews(i));
		this.resetTarget();
		this.ownField = undefined;
	}
	protected resetTarget() {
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
		const spots = placeField("balanced", 2, 1, false, this.alley);
		if (this.alley) {
			others.sort((a, b) => Number(!!b.captain) - Number(!!a.captain));
			others.length = spots.length + 1;
			this.stage.selectField([wk.id, ...others.map((p) => p.id)]);
		}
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
			const out = await this.ball(newOver);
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
			const trace: Partial<Trace> = {};
			const r = simulateBall(this.rng, m, this.venue, this.o.difficulty, this.slips, this.reviews, trace);
			this.analytics.record(m, trace);
			if (r.overComplete || r.inningsComplete) this.o.watch?.ball(undefined, m, this.reviews);
			if (r.inningsComplete || (r.overComplete && to === "over")) break;
		}
		this.simTo = undefined;
		this.stage.guides.hideAll();
		this.hud.hints(undefined);
		this.hud.bowlMenu(undefined);
		this.hud.footwork(undefined);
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
			const { arm, spots } = this.setScene(aiPickBowler(this.rng, m), true);
			this.stage.camera.cut(shots.still(this.mainAt(arm), spots));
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
		else if (over === 1 && i.target !== undefined) audio.say(about("chase", i.batting), 1);
		else if (over === 1) audio.say(i.superOver ? "superover" : about("first", i.batting), 1);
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
		if (which === "partnership") {
			const speaker = this.stage.batter(this.match.striker.player.id);
			const listener = this.stage.batter(this.match.nonStriker.player.id);
			const [x, z] = this.clearest([0, 1.6, -1.6], [0, -3, 3], speaker, listener);
			// Mirror the pair with the speaker so the turn always ends facing the listener.
			const side = speaker.lefty ? -1 : 1;
			speaker.place(x - side * 0.58, z, side * 0.8);
			listener.place(x + side * 0.58, z, -side * 1.46);
			speaker.play("bat_talk", { fade: 0 });
			listener.play("bat_listen", { fade: 0 });
			this.stage.world.setFocus(x, z, 5);
			return shots.glide(
				[x - side * 0.28, 0.54, z + 3.6],
				[x + side * 0.15, 0.62, z + 3.4],
				[x, 1.25, z],
				[x, 1.25, z],
				25,
				3.2,
			);
		}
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
	protected setScene(bowler: Player, preview = false): BallScene {
		const { stage, match: m } = this;
		this.scene = undefined;
		const i = m.current;
		const striker = m.striker.player;
		const nonStriker = m.nonStriker.player;
		const side = sideOf(striker);
		const spin = isSpin(bowler.bowl as NonNullable<Player["bowl"]>);
		const arm = bowler.bowl?.arm === "L" ? -1 : 1;
		const spots = this.humanBowls
			? this.field(side, spin)
			: placeField(this.aiPreset, m.maxOutside, side, spin, this.alley);
		const up = keeperUp(bowler.bowl as NonNullable<Player["bowl"]>, m.inPowerplay);
		const keeperAt = keeperSpot(up, side, this.alley);
		const fielders = makeFielders(TEAMS[i.bowling].players, bowler.id, spots, keeperAt);
		if (this.alley) stage.selectField(fielders.map((f) => f.player.id));
		const wet = dew(m, this.venue);
		const inningsProg = clamp(i.balls / Math.max(1, i.maxOvers * 6), 0, 1);
		const matchProg = clamp((m.innings.length - 1 + inningsProg) / 2, 0, 1);
		stage.field.setDew(wet);
		stage.ball.setWear(inningsProg, wet);
		stage.world.setProgress(matchProg);
		stage.wickets.striker.reset();
		stage.wickets.bowler.reset();
		stage.guides.hideAll();

		const bowlerOvers = (i.bowlers.get(bowler.id)?.balls ?? 0) / 6;
		for (const f of fielders) {
			const a = stage.fielder(f.player.id);
			a.capOff(f.role === "bowler");
			if (f.role === "bowler") {
				a.setSweat(clamp((bowlerOvers / Math.max(2, i.maxOvers * 0.2)) * (spin ? 0.55 : 0.9) + matchProg * 0.22, 0, 1));
				continue;
			}
			a.setSweat(clamp(matchProg * 0.35 + (f.role === "keeper" ? 0.18 : 0), 0, 0.75));
			if (f.role === "keeper") {
				a.place(f.x, f.z, Math.PI);
				// They stand until the bowler is on the way.
				if (preview) a.play("keep_crouch", { fade: 0 });
				else a.loiter({ fade: 0 });
			} else {
				this.station(f);
				a.loiter({ fade: 0 });
			}
		}
		const batActor = stage.batter(striker.id);
		const strikerBalls = i.batters.find((b) => b.player.id === striker.id)?.balls ?? 0;
		batActor.setSweat(clamp(strikerBalls / 45 + matchProg * 0.18, 0, 1));
		batActor.place(-0.2 * side, STANCE_Z, Math.PI);
		batActor.play("bat_stance", { fade: 0 });
		batActor.onTap = preview ? undefined : (hard) => this.audio.batTap(hard);
		const ns = stage.batter(nonStriker.id);
		const nsBalls = i.batters.find((b) => b.player.id === nonStriker.id)?.balls ?? 0;
		ns.setSweat(clamp(nsBalls / 45 + matchProg * 0.18, 0, 1));
		ns.place(-1.45 * arm, -CREASE_Z - BackingUp.START, 0);
		ns.play("bat_idle", { fade: 0 });
		// Far enough across that the hat never hides a short ball on the stumps from the main camera.
		stage.umpires.main.place(-0.7 * arm, -13.1, 0);
		stage.umpires.main.play("ump_idle", { fade: 0 });
		stage.umpires.leg.place((this.alley ? -6.45 : -22) * side, 9.2, (Math.PI / 2) * side);
		stage.umpires.leg.play("ump_idle", { fade: 0 });

		// Work back from the release point to where the bowler starts.
		const bowlerActor = stage.fielder(bowler.id);
		const clip = bowlingClip(bowler.bowl?.style ?? "medium", bowlerActor.personality.armSlot);
		const info = bowlerActor.infoOf(clip);
		const rp = info.releasePoint as [number, number, number];
		const at = rootAt(info, info.events.release as number);
		const from = { x: 0.46 * arm, y: rp[1], z: -STUMPS_Z + releaseReach(spin) };
		const approach = runUp(bowler);
		if (this.alley) approach.length = Math.min(6.2, approach.length);
		// Leaning over moves the hand sideways, by about a metre above the waist for each radian.
		const startX = from.x - ((rp[0] + at.x) * bowlerActor.width + approach.lean) * arm;
		const clipZ = from.z - (rp[2] + at.z) * bowlerActor.width;
		const runZ = clipZ - approach.length;
		bowlerActor.place(startX, runZ, 0);
		bowlerActor.play("idle", { fade: 0 });
		stage.ballHolder = bowlerActor;
		stage.ball.object.visible = true;
		stage.ball.clearTrail();
		// From the bowler's delivery stride to the slips.
		stage.world.setFocus(0, 4, 21);
		this.moment = { toRelease: 4 };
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
			lift: new Backlift(batActor, striker),
			shuffle: new Shuffle(batActor, side),
			feet: new Feet(batActor),
			runUp: approach,
			from,
			clip,
			startX,
			clipZ,
			runZ,
		};
	}

	/** Behind the bat, or right beside it, there is no walking in. */
	private waits(f: Fielder) {
		return f.z > STUMPS_Z || Math.hypot(f.x, f.z - STANCE_Z) < CLOSE_IN;
	}
	/** Start a few paces deep, to walk in with the bowler. */
	private station(f: Fielder) {
		const h = Math.atan2(-f.x, CREASE_Z - f.z);
		const back = this.waits(f) ? 0 : this.alley ? 0.65 : 2.4;
		this.stage.fielder(f.player.id).place(f.x - Math.sin(h) * back, f.z - Math.cos(h) * back, h);
	}
	/** The player's field for whoever is on strike: their own, or the plan they chose. */
	private field(side: 1 | -1, spin: boolean): Position[] {
		const own = this.ownField?.map((p) => ({ ...p, x: p.x * side }));
		return own ?? placeField(this.preset, this.match.maxOutside, side, spin, this.alley);
	}
	/** Send everyone to a different field while the bowler waits. */
	private moveField(s: BallScene, spots: Position[]) {
		s.spots = spots;
		const field = s.fielders.filter((f) => f.role === "field");
		field.forEach((f, i) => {
			const to = spots[i] as Position;
			if (f.x === to.x && f.z === to.z) return;
			f.home = to;
			f.x = to.x;
			f.z = to.z;
			f.heading = Math.atan2(-to.x, STUMPS_Z - to.z);
			this.station(f);
		});
	}
	/** Let the player set the field, on a picture of the whole ground. */
	private editField(s: BallScene, closed: () => void): FieldEditor {
		const { hud, stage, match: m } = this;
		stage.guides.hideAll();
		this.radar(s, false);
		// High behind the bowler, with the ground to the right of the card.
		stage.world.setFocus(0, 0, 80);
		stage.camera.cut(
			this.alley
				? shots.fixed([6, 36, -2], [6, 0, 0], 65)
				: shots.glide([36, 108, -92], [36, 104, -90], [36, 0, -10], [36, 0, -10], 62, 6),
		);
		return hud.editField({
			alley: this.alley,
			spots: s.spots,
			preset: this.ownField ? undefined : this.preset,
			names: s.fielders.filter((f) => f.role === "field").map((f) => f.player.name),
			keeper: s.keeperAt,
			side: s.side,
			plan: (p) => placeField(p, m.maxOutside, s.side, s.spin, this.alley),
			check: (spots) => validateField(spots, m.inPowerplay, m.oneDay, s.side, m.maxOutside),
			change: (spots, chosen) => {
				this.moveField(s, spots);
				// Big enough to find from up here.
				stage.guides.showCue(spots[chosen], 0xffb42e, this.alley ? 1.6 : 7);
			},
			done: (field) => {
				if (field?.preset) this.preset = field.preset;
				if (field) this.ownField = field.preset ? undefined : field.spots.map((p) => ({ ...p, x: p.x * s.side }));
				hud.closePanel();
				stage.guides.hideAll();
				stage.world.setFocus(0, 4, 21);
				stage.camera.cut(this.playShotCamera(s));
				this.radar(s, true);
				closed();
			},
		});
	}

	/** The non-striker makes their own way back to the crease while everyone else gets on with things. */
	protected wander(s: BallScene, after: number) {
		const { backing } = s;
		const { stage, clock } = this;
		let t = 0;
		clock
			.each((gdt) => {
				if (backing.ran || this.scene !== s || !/^bat_(walk|idle|backup)$/.test(backing.actor.clip)) return true;
				if (stage.replayAt !== undefined) return;
				t += gdt;
				if (t < after) backing.wait(gdt);
				else backing.back(gdt);
			})
			.catch(() => {});
	}

	/** Where the main camera stands: over the bowling arm. */
	protected mainAt(arm: number): [number, number, number] {
		const [x, y, z] = this.gantry.S;
		return [x * arm, y, z];
	}
	protected playShotCamera(s: BallScene): Shot {
		const { side, arm, spin, bowlerActor } = s;
		const push: Push = this.humanBats || this.humanBowls ? "still" : spin ? "spin" : "pace";
		return this.humanBats && this.batCam === "batter"
			? shots.batter(side)
			: shots.end(
					this.mainAt(arm),
					() => this.moment,
					push,
					() => this.stage.ball.position,
					{ field: () => s.spots, mark: this.alley ? () => bowlerActor.position.z : undefined },
				);
	}
	/** The speed goes up once the stroke is over, so that it gives nothing away to the batter. */
	private async clocked(s: BallScene, d: Delivery) {
		const { clock, hud, stage } = this;
		const due = clock.now + d.atBat.t + 2;
		await clock.each(() => clock.now >= due);
		if (this.scene === s && stage.replayAt === undefined) hud.speed(d.kmh, d.variation.label);
	}

	/** The next ball as commentators count them: the sixth of the first over is 0.6. */
	protected get ballNumber() {
		const { balls } = this.match.current;
		return `${Math.floor(balls / 6)}.${(balls % 6) + 1}`;
	}
	protected async ball(newOver = false): Promise<RecordOutcome | undefined> {
		const { stage, hud, clock, match: m } = this;
		const card = m.bowlerCard as BowlerCard;
		const bowler = card.player;
		const s = this.setScene(bowler);
		clock.scale = 1;
		this.mood();
		// The name and bowling style are already on screen. Start at the mark with the ball in hand.
		if (newOver && card.balls === 0) {
			const b = s.bowlerActor;
			const { x, z } = b.position;
			b.play("bowl_warmup", { fade: 0, from: 0.25 });
			stage.world.setFocus(x, z, 5);
			stage.camera.cut(
				shots.glide(
					[x + 2.8 * s.arm, 2.9, z + 3.6],
					[x + 2.3 * s.arm, 2.65, z + 3.5],
					[x, 1.23, z],
					[x, 1.23, z],
					19.5,
					2.4,
				),
			);
			hud.skippable(true);
			await this.beat(2.4);
			b.play("idle", { fade: this.skipped ? 0 : 0.18 });
			this.endSkip();
			stage.world.setFocus(0, 4, 21);
			if (this.simTo) return undefined;
		}
		this.ballsSeen++;
		let cam = this.batCam;
		stage.camera.cut(this.playShotCamera(s));

		// A direction chosen for this ball stays until it is played.
		this.input.keepAim(this.humanBats);
		if (this.humanBats) {
			this.onAction = (a) => this.sendFeet(s, a);
			hud.footwork(s.feet.choice);
		}
		const plan = await this.preBall(s);
		if (!plan) {
			this.onAction = undefined;
			this.input.keepAim(false);
			return undefined;
		}
		this.scene = s;
		if (plan.noball) {
			// Overstep where everyone can see it.
			for (const k of ["clipZ", "runZ"] as const) s[k] += 0.4;
			s.from.z += 0.4;
			s.bowlerActor.group.position.z = s.runZ;
		}

		// ---- run-up
		stage.record({
			innings: m.innings.length - 1,
			ball: s.i.log.length,
			number: this.ballNumber,
			striker: s.striker,
			bowler,
			side: s.side,
			arm: s.arm,
		});
		const b = s.bowlerActor;
		const { rate, lean } = s.runUp;
		const release = b.infoOf(s.clip).events.release as number;
		const total = timeToRelease(s.runUp, release);
		const meter = s.spin ? METER.spin : METER.pace;
		const pin = () => clamp(1 - (total - t) / meter, 0, 1);
		const canRelease = () => t > 0.35 && pin() > 0;
		const pace = s.spin ? "spin" : "pace";
		const bowlSpec = s.bowler.bowl;
		const deliveryOpts = bowlSpec
			? {
					style: bowlSpec.style,
					variation: plan.variation,
					effort: plan.effort,
					pace: bowlSpec.pace,
					length: lengthName(plan.target.z),
				}
			: undefined;
		/** Metres they drift across as they set off, to come in on that line. */
		let across = 0;
		if (deliveryOpts) {
			// They run in where their usual ball leaves the hand on line. Any other ball leaves from wherever the hand then is,
			// so that the run-up gives nothing away.
			const usual = b.drift(s.clip, { ...deliveryOpts, variation: "stock", length: "good", effort: 0.5 });
			const now = b.drift(s.clip, deliveryOpts);
			across = -usual.x;
			s.from.x += now.x - usual.x;
			s.from.y += now.y;
		}
		const run = s.spin ? "jog" : "bowl_run";
		/** When the run-up ends and the action begins. */
		const gather = total - release / rate;
		// They set off on the foot that brings them in on the right one, and see to the rest on the way.
		const strides = b.stridesOver(run, gather, (at) => approachSpeed(s.runUp, at));
		const from = ((((TAKE_OFF - strides) % 1) + 1) % 1) * b.infoOf(run).duration;
		b.play(run, { fade: 0.25, lean, delivery: deliveryOpts, from });
		let pressed: number | undefined;
		if (this.humanBowls) {
			this.onAction = (a) => {
				// The press that started the run-up does not count, nor one before the pin has set off.
				if (a === "ground" && pressed === undefined && canRelease()) {
					pressed = pin();
					this.drill?.released(pressed, IDEAL);
				}
			};
		}
		let t = 0;
		let released = false;
		// With nobody playing, some overs begin from the rope behind the bowler.
		let low = this.o.human === undefined && s.i.balls % 6 === 0 && this.dice.chance(0.5);
		if (low) stage.camera.cut(this.lowShot());
		await clock.each((gdt, dt) => {
			t += gdt;
			this.moment.toRelease = Math.max(0, total - t);
			if (low && total - t < 1.2) {
				low = false;
				stage.camera.cut(this.playShotCamera(s));
			}
			if (b.clip !== s.clip) {
				const gone = (at: number) => paced(clamp(at / Math.min(1.8, total * 0.6), 0, 1));
				b.group.position.x += across * (gone(t) - gone(t - gdt));
				b.group.position.z += approachSpeed(s.runUp, t) * gdt;
				b.hitStride(TAKE_OFF, gather - t, (on) => approachSpeed(s.runUp, t + on));
				if (b.group.position.z >= s.clipZ) {
					b.group.position.z = s.clipZ;
					b.play(s.clip, { fade: 0.12, speed: rate, lean, delivery: deliveryOpts, next: "bowl_follow_idle" });
				}
			} else if (b.time >= release) released = true;
			for (const [n, f] of s.fielders.entries()) {
				if (f.role === "bowler") continue;
				const a = stage.fielder(f.player.id);
				// Everybody in their own time, not as one.
				const own = (n * 0.618) % 1;
				if (f.role === "keeper") {
					if (t > total - SETTLE.keeper[pace] && a.clip !== "keep_crouch") a.play("keep_crouch", { fade: 0.55 });
					continue;
				}
				if (this.waits(f)) {
					// They wait where they are, and get down as the bowler gathers. Right by the bat, that is sooner.
					const lead = f.z > STUMPS_Z ? SETTLE.slip : SETTLE.close[pace];
					if (t > total - lead - own * 0.35 && a.clip !== "ready") a.play("ready", { fade: 0.45 });
					continue;
				}
				const [off, there] = [own * 0.5, total * (0.95 - ((own * 7) % 1) * 0.1)];
				if (t < off) continue;
				const u = clamp((t - off) / (there - off), 0, 1);
				const k = (1 - paced(u)) * (this.alley ? 0.65 : 2.4);
				const h = a.heading;
				a.group.position.set(f.x - Math.sin(h) * k, 0, f.z - Math.cos(h) * k);
				// The last pace takes them down into the crouch.
				if (u > 0.93) a.play("ready", { fade: 0.45 });
				else a.play("walk", { fade: 0.4 });
			}
			if (total - t < BackingUp.LEAD) s.backing.forward();
			s.lift.step(total - t, dt);
			this.shuffle(s, dt);
			s.feet.step(total - t, dt);
			if (this.humanBowls) {
				hud.meter(pressed ?? pin(), IDEAL);
				if (pressed === undefined && this.drill && canRelease()) this.drill.meter(pin(), IDEAL);
			}
			if (this.humanBats) this.showAim(s);
			if (cam !== this.batCam) {
				cam = this.batCam;
				this.input.turnAim();
				stage.camera.cut(this.playShotCamera(s));
			}
			return released;
		});
		this.onAction = undefined;

		// ---- delivery
		if (this.humanBowls) {
			const p = pressed ?? 0;
			const off = Math.max(0, Math.abs(p - IDEAL) - 0.035);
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
		const d = bowl(this.rng, s.bowler, plan, this.pitch, s.from);
		stage.field.scuffPitch(s.from.x, -CREASE_Z - 0.15, "footmark");
		stage.recorder.mark("release");
		if (bowlSpec) this.audio.exertion(bowlSpec.pace, plan.effort);
		this.clocked(s, d).catch(() => {});
		this.followThrough(s);
		return this.flight(s, d);
	}

	/** The ball may be slowed down for the batter, but the bowler's body is not. They run off the pitch to their own side. */
	private followThrough(s: BallScene) {
		const b = s.bowlerActor;
		let t = 0;
		let done = 0;
		this.clock
			.each((gdt, dt) => {
				if (b.clip !== s.clip) return true;
				if (gdt > 0) b.setSpeed((s.runUp.rate * dt) / gdt);
				t += dt;
				const k = smoothstep(0, 0.4, t);
				b.heading += s.runUp.veer * s.arm * (k - done);
				done = k;
				return false;
			})
			.catch(() => {});
	}
	/** Reactions that spread out from one moment, each after its own delay. */
	private ripple(s: BallScene, acts: { actor: Actor; clip: string; delay: number; next?: string }[]) {
		const waiting = [...acts];
		let t = 0;
		this.clock
			.each((_, dt) => {
				if (this.scene !== s || this.stage.replayAt !== undefined) return true;
				t += dt;
				for (let i = waiting.length - 1; i >= 0; i--) {
					const { actor, clip, delay, next } = waiting[i];
					if (t < delay) continue;
					actor.play(clip, { fade: 0.25, travel: false, next });
					waiting.splice(i, 1);
				}
				return !waiting.length;
			})
			.catch(() => {});
	}
	/** Fielders near the keeper, closest first. */
	private close(s: BallScene, within: number) {
		const k = s.keeper.position;
		const gap = (f: Fielder) => Math.hypot(f.x - k.x, f.z - k.z);
		return s.fielders
			.filter((f) => f.role === "field" && gap(f) < within)
			.sort((a, b) => gap(a) - gap(b))
			.map((f) => this.stage.fielder(f.player.id));
	}

	/** Choose the ball. Returns undefined if the player asked to simulate instead. */
	protected async preBall(s: BallScene): Promise<DeliveryPlan | undefined> {
		const { hud, stage, clock, match: m, rng } = this;
		const { pitch } = this;
		if (!this.humanBowls) {
			const plan = aiPlan(rng, m, s.bowler, s.side, this.tune, pitch, s.from);
			if (this.humanBats) {
				if (this.ballsSeen <= 12)
					hud.hints([
						["aim", "Aim"],
						["ground", this.o.difficulty === "easy" ? "Hit when the ring turns green" : "Hit along the ground"],
						["loft", "Loft"],
						["defend", "Defend"],
						["step", "Move across to reach the ball"],
						["run", "Run"],
						["back", "Send back"],
					]); // prettier-ignore
				else hud.hints(undefined);
				this.radar(s, true);
			}
			// A long run-up starts sooner, so that every bowler gets through an over in about the same time.
			const cycle = (s.spin ? 3.95 : 5.1) - (this.humanBats ? 0 : 0.45);
			const release = s.bowlerActor.infoOf(s.clip).events.release as number;
			const end = clock.real + clamp(cycle - timeToRelease(s.runUp, release), 0.3, 1.6);
			await clock.each((_, dt) => {
				this.shuffle(s, dt);
				if (this.humanBats) this.showAim(s);
				return clock.real > end || this.simTo !== undefined;
			});
			return this.simTo ? undefined : plan;
		}

		const menu = variationsFor(s.bowler.bowl as NonNullable<Player["bowl"]>);
		let go = false;
		let editor: FieldEditor | undefined;
		const plan = () => (this.ownField ? "Your own" : PRESETS.find((p) => p.id === this.preset)?.label);
		const draw = () => hud.bowlMenu(editor ? undefined : menu, this.variation, plan());
		draw();
		if (this.ballsSeen <= 10)
			hud.hints([
				["aim", "Move the landing spot"],
				["ground", "Start the run-up"],
				["ground", "Press again on the gold band"],
				["back", "Set the field"],
			]);
		else hud.hints(undefined);
		this.radar(s, true);
		this.onAction = (a) => {
			if (editor) {
				if (a === "back") editor.done();
				else if (a === "field") editor.next();
			} else if (a === "back") {
				editor = this.editField(s, () => {
					editor = undefined;
					draw();
				});
				draw();
			} else if (a.startsWith("pick")) {
				const k = Number(a.slice(4)) - 1;
				if (k < menu.length) this.variation = k;
				draw();
			} else if (a === "next" || a === "prev") {
				this.variation = (this.variation + (a === "next" ? 1 : menu.length - 1)) % menu.length;
				draw();
			} else if (a === "field") {
				const at = this.ownField ? -1 : PRESETS.findIndex((p) => p.id === this.preset);
				this.preset = (PRESETS[(at + 1) % PRESETS.length] as (typeof PRESETS)[number]).id;
				this.ownField = undefined;
				this.moveField(s, this.field(s.side, s.spin));
				this.radar(s, true);
				draw();
			} else if (a === "ground" || a === "loft") go = true;
		};
		await clock.each((_, dt) => {
			if (editor) return this.simTo !== undefined;
			const aim = this.worldAim();
			this.marker.x = clamp(this.marker.x + aim.x * dt * 1.5, -1.2, 1.2);
			this.marker.z = clamp(this.marker.z + aim.z * dt * 5, CREASE_Z - 10.5, CREASE_Z + 0.3);
			const plan = this.humanPlan(menu[this.variation]?.id ?? "stock");
			if (!go) this.drill?.landing(plan);
			stage.guides.showCue(this.marker, 0xffb42e, 1.15);
			const at = expectedLine(s.bowler, plan, pitch, s.from);
			stage.guides.showLine(this.marker, { x: at.x, z: CREASE_Z - 0.55 });
			return go || this.simTo !== undefined;
		});
		this.onAction = undefined;
		if (editor) hud.closePanel();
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
	/**
	 * Move the striker across the crease while the player holds a key for it. Once the ball is on its way to `line` they
	 * also go some of the way by themselves, as far as the difficulty lets them.
	 */
	protected shuffle(s: BallScene, dt: number, line?: number) {
		if (!this.humanBats) return;
		// Left and right are the picture's, whichever end it is seen from.
		const right = this.stage.world.camera.matrixWorld.elements[0] as number;
		s.shuffle.step(this.input.step() * Math.sign(right), dt, line, this.tune.line);
	}
	/** Send the striker down the pitch or back into the crease, if that is what was pressed. */
	private sendFeet(s: BallScene, a: Action, flown = 0) {
		const f = this.input.footwork(a);
		if (f && s.feet.choose(f, flown)) this.hud.footwork(s.feet.choice);
	}
	protected showAim(s: BallScene) {
		const a = this.worldAim();
		const { shift, moved } = s.feet;
		const at = { x: s.shuffle.moved * s.side, z: STANCE_Z - 0.2 + moved };
		const beside = { x: 1.25 * s.side + s.shuffle.moved * s.side, z: STANCE_Z - 0.2 + shift / 2 };
		this.stage.guides.showFeet(shift ? beside : undefined, shift > 0 ? 1 : -1);
		this.stage.guides.showAim(at, a.on ? Math.atan2(a.x, a.z) : Math.PI, a.on);
		this.radar(s, true, a.on ? Math.atan2(a.x, a.z) : undefined);
	}
	protected radar(s: BallScene, on: boolean, aim?: number, ball?: { x: number; z: number }) {
		if (this.input.touch) return;
		// Where they are drawn, so that the map and the picture always agree on a run.
		const batters = [s.batActor, s.backing.actor].filter((a) => !a.hidden).map((a) => a.group.position);
		const fielders = this.stage.inNets ? [s.bowlerActor.position] : s.fielders;
		this.hud.drawRadar(
			on
				? { alley: this.alley, fielders, batters, aim, ball, flip: this.humanBats && this.batCam === "batter" }
				: undefined,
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
		/** Metres the feet put between the batter and the stance, and when the ball gets that far. */
		const { feet } = s;
		const level = (z: number) => path.findIndex((p) => p.z >= z) / 480;
		const due = () => d.atBat.t - lead + (level(d.atBat.p.z + feet.shift) - level(d.atBat.p.z));
		let ideal = due();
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
			const stance = this.stance(s);
			const { shift, moved } = feet;
			const rest = shift - moved;
			contact = playShot(
				rng,
				d,
				intent,
				timing,
				{ batter: s.striker, side: s.side, window, settled, stance, help: this.tune.line },
				this.alley,
			);
			const a = s.batActor;
			const info = a.infoOf(contact.shot);
			const cp0 = info.contactPoint as [number, number, number];
			const when = info.events.contact as number;
			const at0 = rootAt(info, when);
			// Meet the ball at the depth this stroke is played, not at one fixed plane.
			const reach0 = (cp0[2] + at0.z) * a.width;
			const z0 = clamp(STANCE_Z - reach0, CREASE_Z - 1.05, CREASE_Z + 0.35) + shift;
			let k = path.findIndex((p) => p.z >= z0);
			if (k < 0) k = path.length - 1;
			hitAt = V(path[k] as Vec3);
			const hit = contact.v !== undefined || contact.playedOn;
			const line = a.clipLine(hitAt, Math.PI);
			const blend = hit ? a.blendFor(contact.shot, line, hitAt.y) : undefined;
			const cp = contactAt(info, blend);
			const at = rootAt(info, when, undefined, blend);
			if (blend) {
				const z = clamp(STANCE_Z - (cp[2] + at.z) * a.width, CREASE_Z - 1.05, CREASE_Z + 0.35) + shift;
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
				through: hit && big(contact, this.alley) ? THROUGH[contact.shot] : undefined,
				next: "bat_idle",
			});
			const root = a.group.position;
			const want = a.toWorld([cp[0] + at.x, 0, cp[2] + at.z], Math.PI, { x: 0, z: 0 });
			// A batter who has to be moved only leans. They lunge a little further where the bat finds the ball anyway.
			const lean = stance === undefined ? 0.5 : hit ? 0.35 : LEAN;
			nudge = new THREE.Vector3(
				clamp(hitAt.x - want.x - root.x, -lean, lean),
				0,
				clamp(hitAt.z - want.z - root.z, rest - 0.3, rest + 0.3),
			);
			if (contact.shot === "leave") {
				nudge.set(0, 0, 0);
				// Biomechanical bouncer duck & sway when leaving a high short-pitched delivery.
				if (d.atBat.p.y > 1.32 && d.kmh > 118) a.duckBouncer(0.85, hitAt.x >= 0 ? 1 : -1);
			}
			// Down the pitch to a spinner and beaten: that takes them out of their ground.
			else if (!hit && !shift && s.spin && CHARGE.test(contact.shot)) nudge.z = -0.45;
			a.ahead.copy(nudge);
			swingStart = t;
			swingEnd = t + remaining;
			nudged = 0;
			if (contact.shot !== "leave") audio.sfx("whoosh", 0.35);
		};

		if (this.humanBats) {
			this.onAction = (a) => {
				if (contact) return;
				if (a !== "ground" && a !== "loft" && a !== "defend") {
					this.sendFeet(s, a, t / d.atBat.t);
					ideal = due();
					return;
				}
				const timing = (t - ideal) / scale;
				decide(this.humanIntent(a, readBall(d, s.side, this.stance(s)), s), timing, this.tune.window);
				this.feedback(contact as unknown as Contact, stride(feet.choice, readBall(d, s.side)).error, feet.choice);
			};
		}
		const ai = this.humanBats ? undefined : aiShot(rng, d, m, s.side, wide, s.spots);
		const aiOff = ai ? aiTiming(rng, d, s.striker, settled, this.tune, ai.kind === "loft") : 0;
		const aiAt = ideal + clamp(aiOff, -0.12, 0.1) * scale;

		const showSpot = this.humanBats && this.o.difficulty !== "hard";
		const cued = this.humanBats && this.o.difficulty === "easy";
		const spot = d.pitched ? { p: d.pitched, t: d.pitched.t } : { p: d.atBat.p, t: d.atBat.t };
		/** Where to stand for the stroke they are shaping to play. A wide is left alone, unless the player goes after it. */
		const line = () => {
			if (wide || !this.tune.line) return undefined;
			const ball = readBall(d, s.side);
			return inLine(this.humanIntent("ground", ball, s), ball);
		};
		const spread = () =>
			timingSpread({ batter: s.striker, window: this.tune.window, settled }) *
			stride(feet.choice, readBall(d, s.side)).window;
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
				stage.fx.pitchBounce(d.pitched, d.kmh / 3.6, this.o.venue);
				stage.field.scuffPitch(d.pitched.x, d.pitched.z, "bounce");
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
				s.batActor.ahead.copy(nudge).multiplyScalar(1 - k);
				nudged = k;
				if (u >= 1) swingContact = 0;
			}
		};
		await clock.each((gdt, dt) => {
			t += gdt;
			if (!contact) {
				s.lift.step(-t / scale, dt);
				this.shuffle(s, dt, line());
				feet.step(-t / scale, dt);
			}
			if (cued) {
				// Stays up past the bounce, and holds the colour the shot was played on.
				const [color, size] = CUES[timingCue((t - ideal) / scale, spread())];
				if (!contact) stage.guides.showCue(spot.p, color, size, t / spot.t);
			} else if (showSpot && d.pitched && t < spot.t) stage.guides.showCue(spot.p, SPOT, 1, t / spot.t);
			else stage.guides.showCue(undefined);
			if (this.humanBats) {
				this.showAim(s);
				const late = (t - ideal) / scale;
				if (!contact) this.drill?.swing(late);
				if (!contact && late > 0.2 && (!cued || late > 0.26 || timingCue(late, spread()) === "late"))
					decide({ kind: "leave", angle: 0 }, 0, 1);
			} else if (!contact && t >= aiAt) decide(ai as ShotIntent, aiOff, 1);
			this.moment.toBat = Math.max(0, meets - t) / scale;
			s.backing.forward();
			place(contact?.v || contact?.playedOn ? Math.min(t, meets) : t);
			common();
			// The keeper goes for a wide as soon as it is clear that the batter will not reach it.
			const missing = contact ? !contact.v && !contact.playedOn : t > ideal + 0.06 * scale;
			if (wide && missing && t > passes(s.keeper, path) - DIVE_LEAD) s.take ??= new KeeperTake(s.keeper, path, t);
			s.take?.step(t);
			return contact !== undefined && t >= meets;
		});
		this.onAction = undefined;
		this.input.keepAim(false);
		stage.guides.hideAll();
		hud.hints(undefined);
		hud.footwork(undefined);
		stage.recorder.mark("contact");
		// When the bat gets there, which is not when the ball does if the stroke was mistimed.
		stage.recorder.mark("swing", swingEnd - t);
		const c = contact as unknown as Contact;

		if (c.v) return this.livePlay(s, d, c, hitAt);
		this.radar(s, false);
		return this.missed(s, d, c, wide, path, t, () => {
			place(t);
			this.input.keepAim(false);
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

	/** Metres the player's striker is across from their guard, or undefined for a batter who sees to it all themselves. */
	private stance(s: BallScene) {
		return this.humanBats ? s.shuffle.moved : undefined;
	}
	private humanIntent(a: "ground" | "loft" | "defend", from: BallAtBat, s: BallScene): ShotIntent {
		const aim = this.worldAim();
		const footwork = s.feet.choice;
		const ball = atFeet(from, footwork);
		if (a === "defend") return { kind: "defend", angle: ball.x > 0.1 ? 18 : -12, footwork };
		if (aim.on)
			return { ...steer(a, (Math.atan2(aim.x * s.side, -aim.z) * 180) / Math.PI, ball, s.fielders, s.side), footwork };
		// No direction held: play the natural stroke for the ball.
		const options = a === "loft" ? [0, -38, 40, -70, 88] : [0, 38, -30, -62, 80, 125];
		const angle = options.reduce((best, x) => {
			const fits = (v: number) => suitability(chooseShot({ kind: a, angle: v }, ball), ball);
			return fits(x) > fits(best) + 0.04 ? x : best;
		});
		return { ...steer(a, angle, ball, s.fielders, s.side), footwork };
	}
	/** `astray` is how badly the feet were wrong for the ball. */
	private feedback(c: Contact, astray: number, feet: Footwork) {
		const late = c.timing > 0;
		if (c.quality === "perfect") this.hud.timing("Perfect", "perfect");
		else if (c.quality === "good")
			this.hud.timing(Math.abs(c.timing) < 0.03 ? "Good" : late ? "Good, a touch late" : "Good, a touch early", "good");
		else if (Math.abs(c.astray ?? 0) > 0.1)
			this.hud.timing((c.astray ?? 0) > 0 ? "Too wide to reach" : "Too close, no room", "bad");
		else if (astray > 0.25)
			this.hud.timing(feet === "back" ? "Too full to go back to" : "Too short to go down to", "bad");
		else if (Math.abs(c.timing) > 0.05) this.hud.timing(late ? "Late" : "Early", "bad");
		else this.hud.timing("Wrong shot for that ball", "bad");
	}

	// ---------------------------------------------------------------- ball in play

	/** `loose` is a ball that came off the pads or got past the keeper instead of off the bat. */
	protected async livePlay(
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
			boundary: this.alley ? ALLEY : undefined,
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
		const live = new LivePlay(
			stage,
			play,
			s.striker,
			s.nonStriker,
			s.bowler.id,
			stage.ball.position,
			s.backing,
			dew(m, this.venue),
			stage.umpires.main,
		);
		// Match the sound and feedback to the force of the stroke, before the soft ball absorbs it.
		const speed = Math.hypot(c.v?.x ?? 0, c.v?.z ?? 0) / (this.alley ? STREET_PACE : 1);
		const nick = !loose && c.quality === "edge" ? nickAppeal(c) : undefined;
		if (!loose && c.quality !== "miss" && c.quality !== "leave") {
			s.batActor.reactToImpact({ quality: c.quality, exitVelocity: c.v as Vec3, incomingKmh: d.kmh, height: at.y });
			if (c.quality === "edge" || c.quality === "mistimed") s.batActor.flinch(0.7);
		}
		if (loose) audio.sfx("pad", loose.off === "legbye" ? 1 : 0.4);
		else audio.batImpact(c.quality, speed, nick && 1 - 0.6 * nick.doubt);
		if (human && !loose)
			this.input.rumble(
				clamp(speed / 40, 0.1, 0.9),
				c.quality === "perfect" ? 0.8 : 0.3,
				c.quality === "perfect" ? 140 : 80,
			);

		const land = live.landing();
		const behindBatter = human && this.batCam === "batter";
		// The stumps the last throw came to.
		let target: THREE.Vector3 | undefined;
		// A ball that has hit them flies off, but the picture everyone wants is there.
		const ballAt = () => (target && play.holder && !play.thrown ? target : stage.ball.position);
		// Someone running needs to see a little more around the ball, a little sooner.
		const [wide, notice] = human ? [13, 3] : [8, 1.6];
		const framing = (): Framing => {
			if (play.boundary) {
				// The race is over. Stay on whoever lost it, or sit back and take in the crowd.
				const { x, z } = stage.ball.position;
				const gap = (f: Fielder) => Math.hypot(f.x - x, f.z - z);
				const beaten = s.fielders.reduce((a, b) => (gap(b) < gap(a) ? b : a));
				return { subject: gap(beaten) < 18 ? new THREE.Vector3(beaten.x, 1, beaten.z) : undefined, width: 18, up: 2 };
			}
			if (play.thrown) target = new THREE.Vector3(0, 0.6, play.thrown.end * STUMPS_Z);
			const f = play.holder ?? play.interceptor;
			if (f && !play.thrown && !(play.holder && target) && (play.interceptAt ?? 0) - play.t < notice) {
				target = undefined;
				return { subject: new THREE.Vector3(f.x, 1, f.z), width: wide };
			}
			// With nobody after it, going in closer would leave only grass and boards.
			return { subject: target, width: target ? wide * 0.8 : 17 };
		};
		const main = this.mainAt(s.arm);
		const [cx, cy, cz] = main;
		// The second camera stands beside the first, and takes over once the ball is on its way.
		const follow = shots.follow(
			this.alley ? [cx + 1.6 * s.arm, cy - 0.5, -22] : [cx + 3 * s.arm, cy + 1.5, cz],
			ballAt,
			framing,
		);
		if (behindBatter && land.z <= 6) stage.camera.blend(shots.follow([1.4 * s.side, 4.6, 21], ballAt, framing));
		else stage.camera.cut(follow, behindBatter ? 0 : 0.3);
		// The main camera sees the whole ball, unless it is hit straight over it. Those are met at the rope.
		let overhead = !behindBatter && Math.hypot(land.x - cx, land.z - cz) < (this.alley ? 9 : 24);

		if (human) {
			this.onAction = (a) => {
				if (a === "run") play.call();
				if (a === "back") play.sendBack();
			};
			// The key to run comes up by itself when there is a run on.
			if (this.ballsSeen <= 12) hud.hints([["back", "Send back"]]);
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
				if (gap < (this.alley ? 12 : 32) || (y - cy) / gap > 0.45) {
					stage.camera.cut(shots.follow(this.ropeSide(land), ballAt, framing));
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
					const claim = !play.walls && bounces === 1 && play.t - bouncedAt < 0.1 && height < 0.25 && c.elevation > 3;
					if (bounced ? claim : height < 0.35) {
						low = { by: stage.fielder(e.fielder.player.id), at: stage.ball.position.clone(), height, bounced };
						stage.recorder.mark("moment");
					}
				}
				this.onPlayEvent(e, play, s, c, loose?.off);
				if (e.type === "boundary" && !loose && stage.glass) {
					const view = stage.glass.start(e, Math.random());
					if (view) {
						overhead = false;
						stage.holdBall();
						stage.ball.clearTrail();
						stage.camera.cut(() => view);
					}
				}
			}
			if (stage.glass?.advance(gdt, stage.ball.position)) {
				// Capture runs after this callback. Mark the first frame with the ball inside.
				stage.recorder.mark("glass", 1 / RATE);
				stage.ball.object.visible = false;
				stage.camera.shake(0.25);
				audio.glassBreak(stage.glass.car);
			}
			const p = stage.ball.position;
			stage.world.setFocus(clamp(p.x, -74, 74), clamp(p.z, -76, 76), 16);
			this.radar(s, this.o.human !== undefined, undefined, p);
			const chance = human ? play.opening : undefined;
			if (chance === "safe") this.drill?.safeRun();
			hud.runCue(chance && { chance, again: play.running || play.runs > 0 });
			audio.footsteps(play.running ? 0.8 : play.interceptor && play.interceptor.speed > 4 ? 0.35 : 0);
			return play.dead;
		});
		this.onAction = undefined;
		audio.footsteps(0);
		live.settle();
		hud.hints(undefined);
		hud.runCue(undefined);
		this.radar(s, false);

		this.wander(s, 0);

		const { stop, walls } = play;
		const result = scorePlay(play, loose ? undefined : c, d, loose?.off);
		if (nick?.doubt && play.caught?.role === "keeper") {
			const catcher = play.caught.player;
			const { out, checked } = await this.decide(s, nick);
			return out
				? this.finishBall(s, result, { contact: c, delivery: d, edgeBehind: true, catcher, checked, stop, walls })
				: this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d, beaten: true, stop, walls });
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
			const shot = () => this.fromRope(() => hands, facing + 1.1, 1.5, [by], 0.1);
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
			dropper: spiller,
			thrower: play.runout?.fielder.player,
			end: play.runout?.end,
			checked,
			stop,
			walls,
		});
	}

	/** A camera in front of the boards, a little way round the rope from where the ball will come down. */
	private ropeSide(land: Vec3): [number, number, number] {
		if (this.alley) return [land.x > 0 ? -6 : 6, 3, land.z > 0 ? -8 : 8];
		const a = Math.atan2(land.z / ROPE_Z, land.x / ROPE_X) + 0.4 * (land.x > 0 ? 1 : -1);
		return [Math.cos(a) * (ROPE_X + 3), 1.7, Math.sin(a) * (ROPE_Z + 3)];
	}

	private onPlayEvent(e: PlayEvent, play: Play, s: BallScene, c: Contact, off?: Extras) {
		const { audio, stage, hud } = this;
		const pan = clamp(-stage.ball.position.x / 60, -0.7, 0.7);
		switch (e.type) {
			case "wall":
				audio.sfx("pad", clamp(e.speed / 16, 0.14, 0.85), -Math.sign(stage.ball.position.x) * 0.65);
				break;
			case "bounce":
				if (e.speed > 9) audio.sfx("bounce", 0.18, pan);
				if (e.speed > 7) stage.fx.pitchBounce(stage.ball.position, e.speed, this.o.venue);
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
				stage.fielder(e.fielder.player.id).flinch(0.95);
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
					stage.fx.stumpImpact({ x: 0, y: 0.55, z: e.end * STUMPS_Z });
					// The last time counts, should there be two.
					stage.recorder.marks.delete("bails");
					stage.recorder.mark("bails");
				};
				const w = e.end === 1 ? stage.wickets.striker : stage.wickets.bowler;
				if (e.direct) {
					broken();
					// The ball can slip between the stumps, but this one was ruled a hit.
					this.clock.wait(0.05).then(
						() => w.broken || w.sweep(e.end, 0.6),
						() => {},
					);
					break;
				}
				audio.sfx("catch", 0.5, pan);
				const at = bailsOff(play);
				if (at === undefined) break;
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
							lucky || lost
								? undefined
								: remark(six ? 0.6 : 0.35, six ? "after_six" : "after_four", about("runs", team)),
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
	protected async thirdUmpire(s: BallScene, what: string, out: boolean, angles: Angle[]): Promise<boolean> {
		if (this.skipped) return false;
		const { stage, hud, audio } = this;
		const ump = stage.umpires.main;
		hud.skippable(true);
		await this.appeal(s);
		stage.recorder.stop();
		this.board("Decision pending");
		// They have stepped out to the side to see the line for themselves.
		ump.place(...this.clearest(this.alley ? [-4.8, 4.8] : [-6, 6, -9, 9], [-11.5, -8.5]), 0);
		ump.play("ump_tv", { fade: 0, from: 0.15, next: "ump_idle" });
		stage.camera.cut(this.closeUp(ump, { span: 1.4, angle: 0.2 }));
		hud.lower(s.i.bowling, "Third umpire", `${what}?`, [], 2.4);
		audio.say("review", 3);
		await this.beat(2.1);
		await this.replay(s.i.bowling, angles, "Third umpire");
		// Everyone in the ground is watching the big screen.
		stage.camera.cut(
			this.alley ? shots.laneScreen(1) : shots.glide([-14, 4, -8], [-13, 4, -7.4], [79, 14, 53], [79, 14, 53], 15, 3),
		);
		await this.beat(0.8);
		this.board(out ? "Out" : "Not out");
		await this.beat(1);
		ump.play(out ? "ump_out" : "ump_notout", { fade: 0, next: "ump_idle" });
		stage.camera.cut(this.closeUp(ump, { ...SIGNAL, angle: 0.2 }));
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
	private async appeal(s: BallScene, edge = false) {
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
				const jump = edge && actor === s.keeper;
				actor.play(jump ? "appeal_jump" : "appeal", { fade: jump ? 0.13 : 0.22, speed, focus });
				calls.splice(i, 1);
			}
			return elapsed >= 0.5;
		});
	}

	/** A good moment for one side. */
	protected cheer(team: TeamId, seconds: number, scale = 1) {
		this.excite(this.crowdFor(team) * scale, seconds);
		this.stage.stadium.crowd.favour(team === crowdSides(this.o.venue, this.match.sides)[0], seconds);
	}
	/** The home crowd roars louder for its own side. */
	private crowdFor(team: TeamId) {
		const { sides } = this.match;
		const { home } = VENUES[this.o.venue];
		if (!sides.some((s) => home.includes(s))) return 0.8;
		return team === crowdSides(this.o.venue, sides)[0] ? 1 : 0.55;
	}

	/** The ball beat the bat. */
	protected async missed(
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
		let how: Miss = c.playedOn ? "playedOn" : resolveMiss(rng, d, c.shot, s.side, s.up, this.stance(s), s.feet.choice);
		if (how === "stumped" && (!m.canBeOut("stumped", extra) || !s.up || s.take?.dive)) how = "keeper";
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
		const release = () => {
			const k = Math.min(path.length - 2, Math.max(1, Math.round(t * 480)));
			const [a, b] = [path[k - 1] as Vec3, path[k] as Vec3];
			stage.freeBall({ x: (b.x - a.x) * 480, y: (b.y - a.y) * 480, z: (b.z - a.z) * 480 });
		};
		move();

		if (how === "bowled" || how === "playedOn") {
			const end = path[Math.round(zAt(STUMPS_Z - 0.04) * 480)] as Vec3;
			if (how === "playedOn") {
				audio.batImpact("edge", d.kmh / 3.6, 0.9);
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
			release();
			const wicket = stage.wickets.striker;
			const by = clock.now + 0.07;
			await clock.each(() => wicket.broken || clock.now > by);
			// Only a feather on a bail: make sure of it.
			if (!wicket.broken) wicket.sweep(1, clamp(d.kmh / 140, 0.5, 1));
			stage.recorder.mark("moment");
			stage.fx.stumpImpact({ x: 0, y: 0.5, z: STUMPS_Z });
			audio.sfx("stumps", 1);
			stage.camera.shake(0.6);
			if (m.canBeOut("bowled", extra)) {
				s.batActor.flinch(1);
				s.batActor.play("bat_bowled", { fade: 0.2 });
				this.ripple(s, [
					{ actor: s.keeper, clip: "celebrate_jump", delay: 0, next: "celebrate_fist" },
					...this.close(s, 6).map((actor, i) => ({ actor, clip: "celebrate_roar", delay: 0.1 + i * 0.15 })),
				]);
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
			await step(Math.min(t + 0.05, zAt(STANCE_Z + s.feet.shift - 0.15)));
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

		// In an enclosed lane the back net takes the ball in place of a keeper.
		if (stage.inNets) {
			release();
			clock.scale = 1;
			await clock.wait(0.7);
			return this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d });
		}

		// Through to the keeper.
		const keeper = s.keeper;
		const gloves = s.fielders[0] as Fielder;
		const past = how === "keeper" && rng.chance(byeChance(d, gloves.player.field, s.up));
		// Even if the foot gets back in time, the keeper may have the bails off to ask.
		const asks =
			how === "keeper" &&
			!past &&
			s.up &&
			s.feet.choice !== "advance" &&
			CHARGE.test(c.shot) &&
			!wide &&
			m.canBeOut("stumped", extra) &&
			this.dice.chance(0.6);
		// Nobody needs to look twice at somebody halfway down the pitch.
		const tight = asks || (how === "stumped" && s.feet.choice !== "advance" && this.dice.chance(0.55));
		// The back foot has to be where the decision says it is when the bails come off.
		const foot = CREASE_Z + (asks ? 0.2 : tight ? -0.17 : -0.35);
		const drag = (dt: number) => {
			if (!asks && how !== "stumped") return;
			const by = foot - s.batActor.backFoot(1, asks);
			if (asks || by < 0) s.batActor.group.position.z += clamp(by * (1 - Math.exp(-14 * dt)), -2.4 * dt, 2.4 * dt);
		};
		s.take ??= new KeeperTake(keeper, path, t);
		const { take } = s;
		await clock.each((gdt, dt) => {
			t += gdt;
			clock.scale = damp(clock.scale, 1, 3, dt);
			const p = path[Math.min(path.length - 1, Math.round(t * 480))] as Vec3;
			take.step(t);
			drag(gdt);
			stage.ball.position.set(p.x, p.y, p.z);
			if (t >= take.arrive && !past) stage.ballHolder = keeper;
			return t >= take.arrive;
		});
		if (past) {
			const at = stage.ball.position.clone();
			return this.livePlay(s, d, c, at, { off: wide ? "wide" : "bye", v: pastKeeper(rng, d), past: gloves });
		}
		audio.sfx("catch", 0.7);
		if (!take.dive) audio.glovePop(d.kmh);
		clock.scale = 1;

		if (asks || how === "stumped") {
			// Straight from the gloves to the bails: the clip opens with a gather they have already made.
			const off = keeper.infoOf("keep_stump").events.break as number;
			keeper.play("keep_stump", {
				from: off - STUMPING,
				fade: 0.1,
				travel: false,
				steps: { to: keeper.group.position, heading: keeper.heading, until: off + 0.1 },
			});
			await clock.each((gdt) => {
				drag(gdt);
				return keeper.clip !== "keep_stump" || keeper.time >= off;
			});
			stage.recorder.mark("moment");
			stage.wickets.striker.sweep(-1, 0.35);
			stage.fx.stumpImpact({ x: 0, y: 0.55, z: STUMPS_Z });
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
				{
					runs: 0,
					extra: extra ?? (wide ? "wide" : undefined),
					wicket: asks ? undefined : { how: "stumped", who: "striker", fielder: by },
				},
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
			s.batActor.flinch(0.85);
			const b = s.bowlerActor;
			// The bowler has to pull up first.
			const upright = (b.infoOf(s.clip).events.release as number) + 1.6;
			const reaction = (i: number) => DISMAY[(s.i.log.length + i) % DISMAY.length];
			this.ripple(s, [
				{ actor: s.batActor, clip: "bat_look", delay: 0.32, next: "bat_idle" },
				{
					actor: b,
					clip: reaction(0),
					delay: b.clip === s.clip ? clamp(upright - b.time, 0.1, 0.8) : 0.1,
					next: "bowl_follow_idle",
				},
				...this.close(s, 6).map((actor, i) => ({ actor, clip: reaction(i + 1), delay: 0.2 + i * 0.15, next: "idle" })),
				...(take.dive ? [] : [{ actor: keeper, clip: "disappoint", delay: 0.4, next: "idle" }]),
			]);
		} else if (!take.dive) this.returnBall(s).catch(() => {});
		await clock.wait(0.7);
		return this.finishBall(s, { runs: 0, extra }, { contact: c, delivery: d, beaten: close, toKeeper: true });
	}

	/** Nothing doing: the keeper lobs the ball to a fielder close by, who sends it on to the bowler, and another claps. */
	private async returnBall(s: BallScene) {
		const [mate, other] = this.close(s, 32);
		if (!mate) return;
		if (other) this.ripple(s, [{ actor: other, clip: "clap", delay: 0.4 }]);
		await this.clock.wait(0.3);
		if (!(await this.toss(s, s.keeper, mate))) return;
		await this.clock.wait(0.4);
		await this.toss(s, mate, s.bowlerActor);
	}
	/** Under-arm from one to another. False if the next ball or a replay takes it away, which ends it at once. */
	private async toss(s: BallScene, from: Actor, to: Actor): Promise<boolean> {
		const { stage, clock } = this;
		const held = (by?: Actor) => this.scene === s && stage.replayAt === undefined && stage.ballHolder === by;
		if (!held(from)) return false;
		const [p, q] = [from.position, to.position];
		const line = Math.atan2(q.x - p.x, q.z - p.z);
		to.pivot(wrapAngle(line + Math.PI - to.heading));
		const face = (dt: number) => {
			for (const [a, h] of [
				[from, line],
				[to, line + Math.PI],
			] as const)
				a.face(h, dt, 5);
		};
		const release = from.infoOf("toss_under").events.release as number;
		from.play("toss_under", { fade: 0.25, travel: false, next: "idle" });
		await clock.each((_, dt) => {
			face(dt);
			return !held(from) || from.clip !== "toss_under" || from.time >= release;
		});
		if (!held(from)) return false;
		stage.ballHolder = undefined;
		const start = stage.ball.position.clone();
		const { point: reach, time: grab } = to.grabPose("catch_waist", 1);
		const point = to.toWorld(reach.toArray(), line + Math.PI);
		const time = clamp(start.distanceTo(point) / 12, 0.5, 1.7);
		const drop = 4.905 * time * time;
		let t = 0;
		await clock.each((_, dt) => {
			if (!held()) return true;
			t = Math.min(time, t + dt);
			face(dt);
			if (to.clip !== "catch_waist" && time - t <= grab)
				to.play("catch_waist", {
					from: grab - (time - t),
					travel: false,
					receive: { point, grab },
					next: "idle",
					steps: { to: to.group.position, heading: line + Math.PI, until: grab },
				});
			const u = t / time;
			stage.ball.position.lerpVectors(start, point, u);
			stage.ball.position.y += drop * u * (1 - u);
			return t >= time;
		});
		if (!held()) return false;
		stage.ballHolder = to;
		return true;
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
	protected async decide(s: BallScene, a: Appeal, path: Vec3[] = [], impactZ = 0) {
		const { stage, clock, rng, audio } = this;
		const ump = stage.umpires.main;
		s.bowlerActor.play("appeal_turn", { fade: 0.16, focus: ump.headPosition(), coast: true });
		await this.appeal(s, a.kind === "behind");
		stage.camera.cut(this.closeUp(s.bowlerActor, { span: 2.1, angle: 0.3, drop: 0.4, heading: Math.PI }));
		await clock.wait(1.3);
		const given = rng.chance(a.given);
		stage.camera.cut(this.closeUp(ump, { ...SIGNAL, angle: 0.2 }));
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
		stage.camera.cut(this.closeUp(ump, { span: 1.4, angle: 0.2 }));
		await this.beat(2.1);

		const live = this.skipped ? undefined : await this.edgeCheck(s, side, a, r, left);
		if (live && a.track) {
			const track = a.track;
			const main = this.mainAt(s.arm);
			// The main camera, stopped as the ball hits the pad, with its path so far drawn in.
			stage.replayAt = recorder.at("moment") ?? 0;
			recorder.pose(stage.replayAt);
			stage.camera.cut(shots.still(main, s.spots));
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
				return { pos, look, fov: lens(THREE.MathUtils.lerp(9.6, 5.3, e), pos.distanceTo(look)), stiff: 1e5 };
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
		stage.camera.cut(this.closeUp(ump, { ...SIGNAL, angle: -0.2 }));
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

	protected async finishBall(s: BallScene, r: BallResult, x: Detail): Promise<RecordOutcome> {
		const { stage, hud, clock, match: m, audio } = this;
		clock.scale = 1;
		hud.meter(undefined);
		const strikerCard = m.striker;
		const outCard = r.wicket?.who === "nonStriker" ? m.nonStriker : strikerCard;
		const bowlerCard = m.bowlerCard as BowlerCard;
		r.kmh ??= Math.round(x.delivery.kmh);
		const out = m.record(r);
		this.analytics.record(m, x);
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
				stage.camera.cut(this.closeUp(ump, { span: 1.5, angle: 0.25 }));
				hud.lower(
					s.i.batting,
					r.extra === "wide" ? "Wide" : "No-ball",
					r.extra === "wide"
						? `${r.runs ? `${r.runs + 1} runs` : "One run"}, ball to be bowled again`
						: `${r.runs ? `${r.runs + 1} runs` : "One run"} and a free hit`,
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
				if (when === "won") await this.victory(s, !r.byes);
				else {
					const ball = m.innings.reduce((n, i) => n + i.log.length, 0);
					const gestures = celebration(this.rng, when, six ? 6 : 4, {
						perfect: x.contact.quality === "perfect",
						milestone: !!out.milestone,
						last: this.savoured?.gestures,
						since: this.savoured && ball - this.savoured.ball,
					});
					if (six) await this.stand(stage.ball.position);
					if (gestures.length) this.savoured = { gestures, ball };
					else await this.afterFour(s);
					for (const g of gestures) await (g === "bat_punch" ? this.punchGloves(s) : this.savour(s, g));
				}
				if (six || this.dice.chance(0.45)) {
					const arc = six && x.contact.v && r.metres ? [this.sixArc(x.contact.v, r.metres)] : [];
					// A lofted ball would take the camera up into an empty sky.
					await this.replay(s.i.batting, [
						this.low(s, [x.contact.elevation < 10 ? "chase" : "bowler", "side", "keeper"]),
						...arc,
					]);
					stage.guides.clearSixArc();
					hud.sixBadge(undefined);
				}
				ump.play(six ? "ump_six" : "ump_four", { fade: 0, next: "ump_idle" });
				if (!this.skipped && (six || this.dice.chance(0.5))) {
					stage.camera.cut(this.closeUp(ump, { span: 1.9, angle: 0.22, drop: 0.25 }));
					await this.beat(1.7);
				} else if (this.dice.chance(0.5)) await this.cutaway(s, "boundary", 1.6);
			} else if (x.dropped) {
				s.bowlerActor.play("hands_on_head", { fade: 0.35, next: "bowl_follow_idle" });
				hud.skippable(true);
				await this.beat(1.7);
				await this.replay(s.i.bowling, [this.low(s, ["catcher"], x.dropper)]);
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
				else await this.beat(x.toKeeper ? 1.1 : 0.65);
			}
			// The chase can also end with a scampered single or a wide.
			if (when === "won" && (r.extra || !r.boundary)) await this.victory(s);
		}
		// Run out going for another, the batter has already walked off.
		if (out.milestone && !strikerCard.out) await this.milestone(s, strikerCard, out.milestone, r);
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

	/** Nothing to celebrate, but television still looks at one of the two while the runs go up. */
	private async afterFour(s: BallScene) {
		const { stage } = this;
		await this.beat(0.6);
		this.lastCut = this.dice.pick(["bowler", "striker"] as const);
		const angle = this.dice.range(0.25, 0.6) * s.side;
		if (this.lastCut === "bowler") stage.camera.cut(this.closeUp(s.bowlerActor, { span: 1.1, angle }));
		else {
			s.batActor.place(...this.clearest([0.9 * s.side, -0.9 * s.side], [7.4, 4.6], s.batActor), Math.PI);
			s.batActor.play("bat_idle", { fade: 0 });
			stage.camera.cut(this.closeUp(s.batActor, { span: 1.1, angle }));
		}
		await this.beat(1.6);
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
			this.stage.camera.cut(this.closeUp(a, { span: this.dice.range(1.3, 1.5), angle }));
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
		const from = 0.1;
		a.play(clip, { fade: 0, from, next: "bat_idle" });
		this.stage.camera.cut(
			// Leave room above the helmet for the bat.
			clip === "bat_pump"
				? this.closeUp(a, { span: this.dice.range(1.6, 1.8), angle, drop: 0.2 })
				: this.closeUp(a, { span: 2.5, angle, drop: -0.05 }),
		);
		await this.beat(a.infoOf(clip).duration - from - (clip === "bat_pump" ? 0 : 0.5));
	}

	/** The winning runs: both batters let go together, then meet in the middle. */
	private async victory(s: BallScene, boundary = false) {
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
		const [one, two] = boundary ? winningHit(this.dice, last) : winners(last);
		const dropping = one === "bat_drop";
		s.batActor.play(one, { fade: 0, from: dropping ? 0 : 0.3, next: dropping ? undefined : "bat_idle" });
		partner.play(two, { fade: 0, from: 0.1, next: "bat_idle" });
		const mid = new THREE.Vector3(x, 1.75, z - 0.5);
		stage.camera.cut(
			this.fromRope(() => mid, Math.PI + 0.2, dropping ? 3 : 2.6, [s.batActor, partner], dropping ? 0.6 : 0.15),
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
			const { x, z } = standFor(a, "bat_punch", heading, { x: mx, z: mz });
			a.place(x, z, heading);
		});
		// Once both are in place, each can look at the other.
		pair.forEach((a, k) => {
			a.play("bat_punch", { fade: 0, next: "bat_idle", focus: pair[1 - k]?.headPosition() });
		});
		const mid = new THREE.Vector3(mx, 1.75, mz);
		stage.camera.cut(this.fromRope(() => mid, (Math.PI / 2) * this.dice.pick([1, -1]), 2.05, pair, 0.42));
		await this.beat(2.4);
	}

	/** Slowing right down for a moment in the recording, framed for where everyone stood on it. `peak` if that is another. */
	private slowly(shot: () => Shot, mark: string, before: number, after: number, peak = mark): Angle {
		const { recorder } = this.stage;
		const at = recorder.at(mark) ?? recorder.at("contact") ?? 0;
		const peaks = [recorder.at(peak) ?? at];
		return {
			shot: () => {
				recorder.pose(at);
				return shot();
			},
			from: at - before,
			to: at + after,
			rate: (t) => rampRate(t, peaks),
		};
	}
	/** The stroke, or the catch if `who` had a hand in one, from one of these places. Never the same twice running. */
	private low(s: BallScene, places: Place[], who?: Player): Angle {
		const { stage } = this;
		const { ball, recorder } = stage;
		const fresh = places.filter((p) => p !== this.lastPlace);
		const place = this.dice.pick(fresh.length ? fresh : places);
		this.lastPlace = place;
		if (place === "catcher" && who) {
			const a = stage.fielder(who.id);
			const at = () => a.group.position.clone().setY(1.15);
			const side = this.dice.pick([0.8, -0.8]);
			const shot = () => shots.low(this.sightline(at(), a.heading + side, 4.6, [a]), at, 4.6);
			// A relay on the rope is worth seeing from the lob.
			return recorder.at("lob") ? this.slowly(shot, "lob", 0.8, 1.9, "moment") : this.slowly(shot, "moment", 0.8, 0.65);
		}
		// The lens stacks bowler, batter and keeper up against the far stand.
		const side = place === "side";
		const middle = new THREE.Vector3(0, 1.05, side ? STANCE_Z : 6.5);
		const width = side ? 4.8 : 6.6;
		const wanted = side ? -(Math.PI / 2) * s.side : place === "keeper" ? 0.2 * s.side : Math.PI + 0.19 * s.arm;
		// From the ends only the batter has to be clear. Umpire and non-striker belong at the edges of that picture.
		const from = () => this.sightline(middle, wanted, side ? width : 2.6, [s.batActor, s.bowlerActor]);
		if (place !== "chase") return this.slowly(() => shots.low(from(), () => middle, width), "contact", 0.5, 0.75);
		const gone = () => (stage.replayAt ?? 0) - (recorder.at("contact") ?? 0);
		const after = { ball: () => ball.position, gone };
		return this.slowly(() => shots.low(from(), () => middle, width, after), "contact", 0.85, 1.6);
	}
	/** The whole flight of a six from up in the stands, with its path drawn in behind the ball and how far it went. */
	private sixArc(v: Vec3, metres: number): Angle {
		const { stage, hud } = this;
		const { recorder, guides } = stage;
		const contact = recorder.at("contact") ?? 0;
		const over = (recorder.at("moment") ?? contact + 3) + 0.8;
		return {
			shot: () => {
				recorder.pose(contact);
				const impact = recorder.at("glass");
				const path =
					(impact !== undefined ? recorder.path(stage.ball.object, contact, impact, FLIGHT_RATE) : undefined) ??
					flightPath(stage.ball.position, v);
				const end = path.at(-1) as Vec3;
				guides.showSixArc(path, metres);
				hud.sixBadge({ metres, kmh: exitSpeed(v) });
				const { S, N, E, W } = this.gantry;
				return shots.flight(acrossFrom([S, N, E, W], path[0] as Vec3, end), path, () => {
					const k = clamp((((stage.replayAt ?? 0) - contact) * FLIGHT_RATE) / (path.length - 1), 0, 1);
					guides.revealSixArc(k);
					return k;
				});
			},
			from: contact - 0.3,
			to: over + 0.6,
			// The last of it slower, with time to read the distance.
			rate: (t) => (t < over ? 1 : 0.35),
		};
	}
	/** Level with the crease from the rope, for a run-out or a stumping. */
	private atCrease(end: 1 | -1, mark: string, width: number, side: 1 | -1): Angle {
		const at = new THREE.Vector3(0, 0.4 + width * 0.09, end * 9.4);
		const from = () => this.sightline(at, (Math.PI / 2) * side, width, []);
		return this.slowly(() => shots.low(from(), () => at, width), mark, 0.8, 0.5);
	}
	/** The bowler's action, the ball down to the bat and the whole stroke from the bowler's end, then the batter's face. */
	private endOn(s: BallScene): Angle {
		const { stage } = this;
		const { recorder } = stage;
		const contact = recorder.at("contact") ?? 0;
		const release = recorder.at("release") ?? contact - 0.6;
		// Stay on the stroke until the ball reaches the pads or stumps.
		const moment = recorder.at("moment") ?? contact;
		const leave = moment - contact < 0.5 ? moment : contact;
		const stand = (a: Actor) => () => a.group.position.clone();
		const who = { bowler: stand(s.bowlerActor), batter: stand(s.batActor), face: this.face(s.batActor) };
		return {
			shot: () =>
				shots.endOn(this.mainAt(s.arm), who, () => {
					const t = stage.replayAt ?? 0;
					return { flight: (t - release) / Math.max(contact - release, 0.1), past: t - leave };
				}),
			// The gather and the delivery stride. The recording always goes back this far.
			from: release - 0.85,
			to: leave + 0.95,
			rate: (t) => rampRate(t, [leave]),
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

	private async wicket(s: BallScene, r: BallResult, card: BatterCard, x: Detail, hatTrick: boolean, strip?: Strip) {
		const { stage, hud, audio, match: m, clock } = this;
		const how = r.wicket?.how;
		const duck = card.runs === 0 ? new DuckWalk() : undefined;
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
			{ reply: s.i.complete ? undefined : remark(0.6, "after_wicket", about("blow", s.i.batting)) },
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
		const kind = joy(this.dice, m, { runs: card.runs, hatTrick, special: DOWN.test(hero.clip) });
		const gone = stage.batter(card.player.id);
		const stood = [gone, ...[s.batActor, stage.batter(s.nonStriker.id)].filter((a) => a !== gone), stage.umpires.main];
		// A send-off is given from the other end, not into somebody's face.
		const apart = hero === s.bowlerActor && hero.group.position.distanceTo(gone.group.position) > 5;
		this.delighted = delight(this.dice, kind, this.delighted, { sendoff: apart, holding: stage.ballHolder === hero });
		const lift = how === "caught" && hero !== s.bowlerActor && kind === "sprint" && stage.ballHolder === hero;
		const party = new Rejoicing(this.dice, stage.fieldingSide, hero, s.bowlerActor, kind, this.delighted, stood, lift);
		const { away } = party;
		// If the scene is skipped before this has taken a step, the next ball must not find it still going.
		let settled = false;
		const over = () => settled || this.skipped || this.scene !== s;
		clock.each((gdt) => over() || stage.replayAt !== undefined || party.step(gdt)).catch(() => {});
		// On the other side from the celebrations.
		const off = Math.sin(away) > 0 ? -1 : 1;
		this.trudge(new Trudge(gone, (Math.PI / 2) * off, this.alley ? { wall: LANE.x - 1 } : {}), over);
		await this.beat(0.25);
		// The taker on the run with everyone after them, the bowler, the stands, then the batter.
		const close = this.delighted === "wave" || this.delighted === "hush";
		stage.camera.cut(
			DOWN.test(hero.clip) && !hero.done
				? this.closeUp(hero, { span: 2.4, angle: 0.5, drop: -0.28, heading: away })
				: close
					? this.closeUp(hero, { span: 1.15, angle: 0.17, heading: away })
					: this.closeUp(hero, { span: 2.1, angle: 0.3, drop: 0.52, heading: away }),
		);
		await this.beat(2.1);
		if (!party.readyToMeet) await this.until(() => over() || party.readyToMeet);
		const meeting = lift ? hero : s.bowlerActor;
		const mate = party.cut(meeting);
		const both = new THREE.Vector3();
		stage.camera.cut(
			mate && !lift
				? this.fromRope(
						() => both.lerpVectors(meeting.headPosition(), mate.headPosition(), 0.42),
						meeting.heading + 0.3,
						1.4,
						[meeting, mate],
						0.36,
					)
				: this.closeUp(meeting, lift ? { span: 2.5, angle: 0.94, drop: 0.4 } : { span: 1.4, angle: 0.3 }),
		);
		await this.beat(lift ? 1.7 : 1.3);
		stage.camera.cut(this.crowdShot());
		await this.beat(1.4);
		if (kind !== "clap" && !over()) await this.huddle(party, away);
		// A set batter or a late chase wicket. Pause the walk for a moment
		// as the focus shifts to the crowd, then pick it up after the replay.
		const costly = card.runs >= 40 || (s.i.target !== undefined && m.ballsLeft <= 12);
		if (costly && !this.skipped) gone.play("bat_frustrated", { fade: 0, travel: false });
		const framing = costly ? { span: 1.9, angle: 0.65, drop: 0.34 } : { span: 1.15, angle: 0.35 };
		stage.camera.cut(shots.pullFocus(this.closeUp(gone, framing), 1.25));
		this.lastCut = "striker";
		await this.beat(1.5);

		const side = this.dice.pick([1, -1] as const);
		if (!x.checked)
			await this.replay(
				team,
				how === "runout"
					? [this.atCrease(x.end ?? 1, "bails", 9, side), this.atCrease(x.end ?? 1, "bails", 4.4, side === 1 ? -1 : 1)]
					: [
							this.endOn(s),
							how === "stumped"
								? this.atCrease(1, "moment", 4.4, side)
								: how === "caught" && x.catcher && !x.edgeBehind
									? this.low(s, ["catcher"], x.catcher)
									: this.low(s, ["keeper", "side"]),
						],
			);

		// The long walk.
		if (!this.skipped) {
			hud.strip(strip);
			// Still the way they set off.
			gone.place((this.alley ? 1.65 : 8) * off, 6, (Math.PI / 2) * off);
			const narrow = !!this.alley;
			const clip = walkOff(this.dice, { runs: card.runs, runOut: how === "runout", narrow, last: this.walkedOff });
			this.walkedOff = clip;
			this.trudge(
				new Trudge(gone, (Math.PI / 2) * off, { on: true, wall: narrow ? LANE.x + 0.1 : undefined, clip }),
				over,
			);
			// The bat hangs, or trails, on the side of the top hand. Where it touches the turf the turf has to be in the picture.
			const top = card.player.hand === "L" ? -1 : 1;
			const framing =
				clip === "bat_dejected_drag"
					? { span: 2.6, angle: 0.75 * top, drop: 0.74 }
					: clip === "bat_dejected_smash"
						? { span: 2.7, angle: 0.6 * top, drop: 0.7 }
						: { span: 1.4, angle: 0.35 };
			// The fielders are still running to each other.
			stage.camera.cut(this.closeUp(gone, { ...framing, ahead: [0.5, 1, 1.5, 2, 2.5, 3] }));
			const lower = hud.lower(
				s.i.batting,
				card.player.name,
				howOut(card),
				[
					{ label: "Runs", value: card.runs },
					{ label: "Balls", value: card.balls },
					{ label: "Fours", value: card.fours },
					{ label: "Sixes", value: card.sixes },
				],
				0, // Cleared on the cut, even if the walk is paused or skipped.
			); // prettier-ignore
			if (duck) lower.append(duck.element);
			const duration = 3.4;
			const quackAt = 1.05;
			const { events, groundPoint } = gone.infoOf(clip);
			let beaten = false;
			let elapsed = 0;
			let stopQuack: (() => void) | undefined;
			try {
				await this.until((dt) => {
					if (this.skipped) return true;
					if (duck && elapsed < quackAt && elapsed + dt >= quackAt) stopQuack = audio.sfx("quack", 0.48);
					elapsed += dt;
					if (!beaten && gone.clip === clip && gone.time >= (events.ground ?? Infinity)) {
						beaten = true;
						const [x, , z] = groundPoint as [number, number, number];
						const at = new THREE.Vector3(x * top, 0, z).multiplyScalar(gone.width).applyEuler(gone.group.rotation);
						stage.fx.turfThump(at.add(gone.group.position), gone.heading, this.o.venue);
						audio.sfx("bounce", 0.6);
						audio.sfx("bat_soft", 0.55);
					}
					duck?.step(elapsed / duration, elapsed - quackAt);
					return elapsed >= duration;
				});
			} finally {
				stopQuack?.();
			}
		}
		hud.clearLower();
		const i = m.current;
		if (!i.complete) {
			this.syncBatters();
			const fresh = [m.striker, m.nonStriker].find((b) => b.balls === 0 && b.runs === 0 && b !== card);
			if (fresh) {
				// The celebrations are over by now, and the field is back in place.
				settled = true;
				this.layoutIdle();
				stage.ball.object.visible = true;
				const a = stage.batter(fresh.player.id);
				const { x, z, way, angle } = this.wayIn(a, 1.4);
				a.place(x, z, (Math.PI / 2) * way);
				a.play("bat_walk", { fade: 0 });
				stage.camera.cut(this.closeUp(a, { span: 1.4, angle }));
				hud.lower(
					i.batting,
					fresh.player.name,
					`Number ${i.batters.indexOf(fresh) + 1}. ${fresh.player.hand === "R" ? "Right" : "Left"}-hand bat`,
					[],
					2.8,
				);
				clock
					.each((gdt) => {
						if (a.clip !== "bat_walk") return true;
						a.group.position.x += way * gdt * 1.55;
						return this.skipped;
					})
					.catch(() => {});
				await this.beat(2.6);
				hud.clearLower();
			}
		}
	}

	/** Everyone round whoever took the wicket, arms on shoulders, with the last of them running in to join. */
	private async huddle(party: Rejoicing, away: number) {
		const { stage } = this;
		const who = party.circle;
		if (!who.length) return;
		const { x, z } = party.middle;
		const inside = this.alley ? LANE.x - 1.8 : Infinity;
		const mid = new THREE.Vector3(clamp(x, -inside, inside), 1.62, z);
		const shot = this.fromRope(() => mid, away + 0.2, 1.6, who, 0.4);
		const { pos } = shot(0, 0);
		// Nobody can hold the ball and put both arms round the others.
		stage.ballHolder = undefined;
		stage.ball.object.visible = false;
		party.gather(mid, Math.atan2(pos.x - mid.x, pos.z - mid.z));
		stage.camera.cut(shot);
		await this.beat(2.9);
	}

	/** Where a new batter walks in from, so that nobody else and no stumps are in a picture `span` metres high. */
	private wayIn(a: Actor, span: number) {
		const others = this.stage.allActors.filter((b) => b !== a && !b.hidden).map((b) => b.group.position);
		// A wicket between them and the lens is as much in the way as a person.
		const things = [...others, { x: 0, z: STUMPS_Z }, { x: 0, z: -STUMPS_Z }];
		const width = (span * 16) / 9;
		let best = { x: -14, z: 4, way: 1, angle: 0.4 };
		let least = Number.POSITIVE_INFINITY;
		for (const way of [1, -1])
			for (const z of [4, -4, 0, 8, -8, 14, -14])
				for (const x of this.alley ? [-6.3 * way, -5 * way] : [-14 * way, -20 * way])
					for (const angle of [0.4, -0.4]) {
						const [px, , pz] = this.sightline({ x, z }, (Math.PI / 2) * way + angle, width, [a]);
						// The camera pans with them, so look at both ends of the walk.
						const cost = [0, 4].reduce(
							(sum, by) => sum + crowding({ x: px, z: pz }, { x: x + by * way, z }, width, things),
							0,
						);
						if (cost < least) [best, least] = [{ x, z, way, angle }, cost];
					}
		return best;
	}

	/** The one walk goes on until the next begins, and never stops short of the picture that shows it. */
	private trudge(walk: Trudge, over: () => boolean) {
		this.trudging = walk;
		this.clock
			.each((gdt) => {
				if (this.trudging !== walk) return true;
				if (over()) {
					walk.halt();
					return true;
				}
				return this.stage.replayAt === undefined && walk.step(gdt);
			})
			.catch(() => {});
	}

	private async milestone(s: BallScene, card: BatterCard, n: 50 | 100, result: BallResult) {
		const { stage, hud, audio } = this;
		hud.skippable(true);
		const a = s.batActor;
		const running = n === 100 && !result.boundary && !result.overthrow && !result.wicket && result.runs > 0;
		const salute = running ? "bat_century" : this.dice.chance(n === 100 ? 0.6 : 0.3) ? "bat_sword" : "bat_fifty";
		if (running) {
			// Re-stage the final few metres at the end the striker ran to.
			const end = result.runs % 2 ? -1 : 1;
			const info = a.infoOf(salute);
			const reach = rootAt(info, info.events.ground).z + (info.groundPoint as [number, number, number])[2];
			a.place(0.95 * s.side, end * (CREASE_Z - reach * a.width), end > 0 ? 0 : Math.PI);
		} else a.place(0.6, 6, Math.PI);
		a.play(salute, { fade: 0, next: "bat_idle" });
		audio.say(n === 50 ? "fifty" : "hundred", 3);
		audio.sfx("applause", 1);
		this.cheer(s.i.batting, 6);
		stage.camera.cut(
			this.closeUp(a, {
				span: running ? 3.1 : 2.3,
				angle: running ? 0.78 * s.side : salute === "bat_sword" ? 0.32 * s.side : 0.3,
				drop: running ? 0.38 : 0.08,
			}),
		);
		hud.batterCard(s.i.batting, card, 4.4);
		hud.wagon(s.i.batting, card, 4.4);
		await this.beat(4.2);
		hud.clearLower();
		hud.wagon(s.i.batting, undefined);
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
			replays: this.lookBack,
		});
		void audio.music(undefined);
		hud.visible(true);
	}

	private async finish(result: MatchResult) {
		const { stage, hud, audio, match: m } = this;
		const w = result.winner as TeamId;
		this.o.watch?.finished(m, result, this.played);
		audio.setTension(this.o.venue, 0);
		this.endSkip();
		void audio.music("sting_win");
		audio.say(about("win", w) ?? "victory", 4);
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
		const middle = this.alley ? 0 : 6;
		const triumph = new Triumph(this.dice, stage.fieldingSide, middle, 0);
		let party: { step(dt: number): unknown } = triumph;
		this.clock.each((gdt) => void party.step(gdt)).catch(() => {});
		stage.camera.cut(this.fromRope(() => new THREE.Vector3(middle, 1.2, 0), Math.PI / 2, 6, stage.fieldingSide, 0.45));
		hud.skippable(true);
		await this.beat(6);
		if (!this.skipped) {
			const l = m.innings.map((i) => i.batting).find((t) => t !== w) as TeamId;
			const others = stage.bringOut(l, TEAMS[l].players.slice(0, 6));
			party = new Farewell(stage.fieldingSide, others, middle, 0);
			const line = [...stage.fieldingSide, ...others];
			// Down the line, so that every pair of hands can be seen.
			stage.camera.cut(this.fromRope(() => new THREE.Vector3(middle + 0.55, 1.2, 0.6), 0.45, 3.6, line, 0.35));
			await this.beat(5.5);
		}
		this.endSkip();
		hud.visible(false);
		void audio.music("theme", true);
		stage.camera.cut(shots.glide([-60, 40, 40], [-20, 34, 66], [0, 4, 0], [0, 4, 0], 48, 40));
		await hud.scorecard(m, {
			title: result.text,
			button: this.o.leave ?? "Main menu",
			extra: result.playerOfMatch && { label: "Player of the match", value: result.playerOfMatch.name },
			replays: this.lookBack,
		});
	}

	/** Name of the length the ball landed on, for tests and debugging. */
	static lengthOf(d: Delivery) {
		return d.pitched ? lengthName(d.pitched.z) : "fulltoss";
	}
}

/** An umpire with a finger up: room above the hat for the hand. */
const SIGNAL = { span: 1.5, drop: 0.18 };

const s2 = (stage: Stage) => {
	const p = stage.ball.position;
	return { x: clamp(p.x, -70, 70), z: clamp(p.z, -72, 72) };
};
