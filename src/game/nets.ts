import * as THREE from "three";
import type { AudioDesk } from "../audio/audio.ts";
import { clamp, DEG, damp, type Rng, type Vec3 } from "../core/math.ts";
import {
	type Bowling,
	type BowlStyle,
	isSpin,
	type Player,
	type Sides,
	STYLE_LABEL,
	TEAMS,
	type TeamId,
} from "../data/teams.ts";
import { along, flight } from "../physics/flight.ts";
import { BALL_R, newBall } from "../sim/ballistics.ts";
import type { Contact } from "../sim/batting.ts";
import type { Pitch } from "../sim/conditions.ts";
import {
	aimLine,
	type Delivery,
	type DeliveryPlan,
	LENGTHS,
	type LengthName,
	type Variation,
	type VariationInfo,
	variationsFor,
} from "../sim/delivery.ts";
import type { BowlerCard, MatchResult, RecordOutcome } from "../sim/rules.ts";
import type { NetsHud } from "../ui/nets.ts";
import { lens, type Shot, shots } from "./camera.ts";
import { type BallScene, Director, type MatchOptions } from "./director.ts";
import type { Action, Input } from "./input.ts";
import type { Caption } from "./replayView.ts";
import type { Stage } from "./stage.ts";
import type { BallInfo } from "./tapes.ts";

// ------------------------------------------------------------------ what to bowl

export const STYLES: readonly BowlStyle[] = ["fast", "medium", "offspin", "legspin", "orthodox"];
/** A different one each ball. */
export type Mixed = "mixed";
export const NET_LENGTHS: readonly (LengthName | Mixed)[] = ["mixed", "yorker", "full", "good", "short", "bouncer"];
const LENGTH_LABEL: Record<LengthName | Mixed, string> = {
	mixed: "Mixed",
	yorker: "Yorker",
	full: "Full",
	good: "Good length",
	short: "Short",
	bouncer: "Bouncer",
};

/** For a side with nobody who bowls that way: what one of their other bowlers sends down instead. */
const STAND_IN: Record<BowlStyle, Bowling> = {
	fast: { style: "fast", arm: "R", pace: 142, skill: 86, movement: 76 },
	medium: { style: "medium", arm: "R", pace: 132, skill: 80, movement: 70 },
	offspin: { style: "offspin", arm: "R", pace: 89, skill: 82, movement: 74 },
	legspin: { style: "legspin", arm: "R", pace: 87, skill: 85, movement: 84 },
	orthodox: { style: "orthodox", arm: "L", pace: 89, skill: 83, movement: 72 },
};
/** The side's best bowler of a kind, or the nearest thing to one bowling as if they were. */
export function netBowler(team: TeamId, style: BowlStyle): Player {
	const bowlers = TEAMS[team].players
		.filter((p): p is Player & { bowl: Bowling } => p.bowl !== undefined)
		.sort((a, b) => b.bowl.skill - a.bowl.skill);
	const own = bowlers.find((p) => p.bowl.style === style);
	if (own) return own;
	const spin = isSpin(STAND_IN[style]);
	const other = bowlers.find((p) => isSpin(p.bowl) === spin) ?? (bowlers[0] as Player);
	return { ...other, bowl: STAND_IN[style] };
}

const step = <T>(items: readonly T[], at: T, by: number) =>
	items[(items.indexOf(at) + by + items.length) % items.length] as T;

/** What the player has asked the bowler for, and how the batting has gone. No pictures, so tests can run it. */
export class NetsSession {
	readonly team: TeamId;
	style: BowlStyle = "medium";
	variation: Variation | Mixed = "stock";
	length: LengthName | Mixed = "good";
	/** Every ball so far, oldest first. */
	readonly balls: Reading[] = [];

	constructor(team: TeamId) {
		this.team = team;
	}
	get bowler(): Player {
		return netBowler(this.team, this.style);
	}
	get menu(): VariationInfo[] {
		return variationsFor(this.bowler.bowl as Bowling);
	}
	get labels() {
		return {
			style: STYLE_LABEL[this.style],
			variation: this.menu.find((v) => v.id === this.variation)?.label ?? "Mixed",
			length: LENGTH_LABEL[this.length],
		};
	}

	setStyle(style: BowlStyle) {
		this.style = style;
		// Not everyone has a googly. Fall back on the ball they bowl most.
		if (this.variation !== "mixed" && !this.menu.some((v) => v.id === this.variation))
			this.variation = (this.menu[0] as VariationInfo).id;
	}
	cycle(what: "style" | "variation" | "length", by: 1 | -1 = 1) {
		if (what === "style") this.setStyle(step(STYLES, this.style, by));
		else if (what === "length") this.length = step(NET_LENGTHS, this.length, by);
		else this.variation = step([...this.menu.map((v) => v.id), "mixed"], this.variation, by);
	}
	/** Take a button press. True if it changed what is bowled next. */
	press(a: Action): boolean {
		if (a === "review") this.cycle("style");
		else if (a === "next") this.cycle("variation");
		else if (a === "prev") this.cycle("variation", -1);
		else if (a === "field") this.cycle("length");
		else if (a.startsWith("pick")) this.setStyle(STYLES[Number(a.slice(4)) - 1] as BowlStyle);
		else return false;
		return true;
	}

	/** The next ball, on or just outside off stump. */
	plan(rng: Rng, side: 1 | -1, pitch: Pitch, from: Vec3): DeliveryPlan {
		const { bowler } = this;
		const variation = this.variation === "mixed" ? rng.pick(this.menu).id : this.variation;
		const length =
			this.length === "mixed" ? rng.pick(["yorker", "full", "good", "good", "short"] as const) : this.length;
		// Spinners pitch their good ball a little further up.
		const up = length === "good" && isSpin(bowler.bowl as Bowling) ? 1.1 : 0;
		const line = rng.range(-0.02, 0.3) * side;
		const plan: DeliveryPlan = {
			variation,
			target: { x: line, z: LENGTHS[length] + up },
			release: 0.92,
			noball: false,
			effort: 0.3,
		};
		return aimLine(bowler, plan, pitch, from, line);
	}

	note(r: Reading) {
		this.balls.push(r);
	}
	get summary() {
		const played = this.balls.filter((b) => b.timing !== undefined);
		const total = played.reduce((n, b) => n + b.sweet, 0);
		return {
			balls: this.balls.length,
			middled: played.filter((b) => b.quality === "perfect" || b.quality === "good").length,
			/** Average sweet spot over the strokes played, 0-100. */
			sweet: played.length ? Math.round(total / played.length) : 0,
			best: Math.max(0, ...this.balls.map((b) => b.exit ?? 0)),
		};
	}
}

// ------------------------------------------------------------------ what came of it

/** What a batting coach would read out after a ball. */
export interface Reading {
	quality: Contact["quality"];
	/** Milliseconds early (below zero) or late. Undefined when no stroke was played. */
	timing?: number;
	/** 0-100: how near the middle of the bat. */
	sweet: number;
	/** Off the bat, km/h. */
	exit?: number;
	zone?: string;
	/** Metres to where the ball stops, or to the rope. */
	distance?: number;
	/** Where the shot would finish on the field map, even when the nets catch it. */
	end?: { x: number; z: number };
	/** It would reach the rope with nobody in the way. */
	reaches?: 4 | 6;
}

/** An error at which the bat misses altogether. See playShot. */
const MISS = 1.95;

/** Name for the part of the field in a direction, by the same angles as `Contact.angle`. */
export function zoneOf(angle: number): string {
	const a = Math.abs(angle);
	const off = angle > 0;
	if (a < 10) return "Straight";
	if (a < 35) return off ? "Long off" : "Long on";
	if (a < 68) return off ? "Cover" : "Midwicket";
	if (a < 108) return off ? "Point" : "Square leg";
	if (a < 165) return off ? "Third man" : "Fine leg";
	return "Behind";
}

export function readContact(c: Contact): Reading {
	if (c.quality === "leave") return { quality: "leave", sweet: 0 };
	const sweet = Math.round(clamp(1 - c.error / MISS, 0, 1) * 100);
	const r: Reading = { quality: c.quality, timing: Math.round(c.timing * 1000), sweet };
	if (!c.v) return r;
	const f = flight(newBall(c.from, c.v));
	const end = along(f, f.rope ?? Number.POSITIVE_INFINITY, { x: 0, y: 0, z: 0 });
	r.end = { x: end.x, z: end.z };
	r.exit = Math.round(Math.hypot(c.v.x, c.v.y, c.v.z) * 3.6);
	r.zone = zoneOf(c.angle);
	r.distance = Math.round(Math.hypot(end.x - c.from.x, end.z - c.from.z));
	const { rope } = f;
	if (rope !== undefined) r.reaches = f.bounces.some((b) => b.t < rope) ? 4 : 6;
	return r;
}

// ------------------------------------------------------------------ on the field

const NOTHING: RecordOutcome = { overComplete: false, inningsComplete: false, matchComplete: false, hatTrick: false };
/** Seconds of the ball in flight to watch before the next one. */
const WATCH = 2.6;

/** One ball after another with nothing at stake: no score, no overs, no fielders, and no umpire to answer to. */
export class Nets extends Director {
	readonly session: NetsSession;
	private readonly panel: NetsHud;

	constructor(
		stage: Stage,
		hud: NetsHud,
		audio: AudioDesk,
		input: Input,
		o: Omit<MatchOptions, "overs"> & { human: TeamId },
		sides: Sides,
	) {
		// The player's side bats, twelve overs into a T20: an old ball, and a batter who is set.
		super(stage, hud, audio, input, { ...o, overs: 20 }, sides);
		this.panel = hud;
		this.session = new NetsSession(this.match.current.bowling);
		this.match.current.balls = 72;
		this.match.striker.balls = 24;
	}

	/** Goes on until the player leaves, which ends it with `Abandoned`. */
	override async run(): Promise<MatchResult> {
		this.newInnings();
		this.hud.visible(true);
		this.draw();
		for (;;) {
			this.skipped = false;
			this.callUp();
			await this.ball();
		}
	}

	protected override get ballNumber() {
		return String(this.ballsSeen);
	}
	protected override caption({ number }: BallInfo): Caption {
		return { team: "", over: "", label: number, number: `Ball ${number}`, title: "In the nets", big: false };
	}
	private draw() {
		this.panel.controls(this.session.labels);
		this.panel.reading(this.session.balls.at(-1), this.session.summary);
	}
	/** Hand the ball to whoever bowls the kind asked for. */
	private callUp() {
		const player = this.session.bowler;
		const i = this.match.current;
		const card: BowlerCard = {
			player,
			balls: 0,
			runs: 0,
			wickets: 0,
			wides: 0,
			noballs: 0,
			dots: 0,
			maidens: 0,
		};
		i.bowlers.set(player.id, card);
		i.bowler = player.id;
		return player;
	}

	protected override act(a: Action) {
		if (a === "sim") return;
		if (!this.clock.paused && this.session.press(a)) return this.panel.controls(this.session.labels);
		// Review changes bowler here. With no runs to call, use that button to advance instead.
		super.act(a === "run" ? "review" : a);
	}

	protected override setScene(bowler: Player, preview = false): BallScene {
		const s = super.setScene(bowler, preview);
		s.fielders = s.fielders.filter((f) => {
			const hide = f.role === "field" || (this.stage.inNets && f.role === "keeper");
			this.stage.fielder(f.player.id).hidden = hide;
			return !hide;
		});
		if (this.stage.inNets) s.backing.actor.hidden = true;
		s.spots = [];
		this.stage.mood = 0.12;
		return s;
	}

	protected override mainAt(arm: number): [number, number, number] {
		return this.stage.inNets ? [0, 9.8, -72] : super.mainAt(arm);
	}

	/** Keep both ends between the controls and the readout, tightening as the bowler approaches. */
	protected override playShotCamera(s: BallScene): Shot {
		if (!this.stage.inNets || this.batCam === "batter") return super.playShotCamera(s);
		const pos = new THREE.Vector3(...this.mainAt(s.arm));
		return () => {
			const z = Math.min(-9, s.bowlerActor.position.z);
			const near = Math.atan2(pos.y, z - pos.z);
			const far = Math.atan2(pos.y - 2, 9 - pos.z);
			const tilt = (near + far) / 2 + 0.006;
			const look = new THREE.Vector3(0, pos.y + Math.tan(tilt) * pos.z, 0);
			const fov = Math.max(lens(10.4, 9 - pos.z), (near - far) / (0.72 * DEG));
			return { pos, look, fov, stiff: 9 };
		};
	}

	protected override async preBall(s: BallScene): Promise<DeliveryPlan> {
		const { hud, clock, session } = this;
		if (this.ballsSeen <= 6)
			hud.hints([
				["aim", "Aim"],
				["ground", this.o.difficulty === "easy" ? "Hit when the ring turns green" : "Hit along the ground"],
				["loft", "Loft"],
				["defend", "Defend"],
			]);
		else hud.hints(undefined);
		let style = session.style;
		let ready = clock.real + 0.9;
		await clock.each(() => {
			if (session.style !== style) {
				// Someone else has to walk back to their mark.
				style = session.style;
				Object.assign(s, this.setScene(this.callUp()));
				this.stage.camera.cut(this.playShotCamera(s));
				ready = clock.real + 0.9;
			}
			this.showAim(s);
			return clock.real >= ready;
		});
		return session.plan(this.rng, s.side, this.pitch, s.from);
	}

	/** Note a stroke, or the lack of one, and read it out. */
	private report(c: Contact) {
		this.session.note(readContact(c));
		this.draw();
	}

	/** Follow the ball for a moment. There is nobody to field it, and nobody runs. */
	protected override async livePlay(
		s: BallScene,
		d: Delivery,
		c: Contact,
		at: THREE.Vector3,
		loose?: { v: Vec3 },
	): Promise<RecordOutcome> {
		const { stage, clock, audio } = this;
		const v = loose?.v ?? (c.v as Vec3);
		const speed = Math.hypot(v.x, v.z);
		if (loose) audio.sfx("pad", 0.7);
		else {
			if (c.quality !== "leave" && c.quality !== "miss")
				s.batActor.reactToImpact({ quality: c.quality, exitVelocity: v, incomingKmh: d.kmh, height: at.y });
			if (c.quality === "edge") audio.sfx("bat_edge", 0.8);
			else if (speed > 21) audio.sfx("bat_hard", clamp(speed / 34, 0.55, 1));
			else audio.sfx("bat_soft", 0.8);
			const sweet = c.quality === "perfect";
			this.input.rumble(clamp(speed / 40, 0.1, 0.9), sweet ? 0.8 : 0.3, sweet ? 140 : 80);
			this.report(c);
		}
		stage.ballHolder = undefined;
		if (stage.inNets) {
			stage.ball.position.copy(at);
			stage.freeBall(v);
			clock.scale = 1;
			const end = this.session.balls.at(-1)?.end;
			if (end) this.radar(s, true, Math.atan2(v.x, v.z), end);
			// Follow straight drives back down the lane. Square shots die in the side net beside the batter.
			const from =
				this.batCam === "batter" ? new THREE.Vector3(1.4 * s.side, 3.6, 19) : new THREE.Vector3(...this.mainAt(s.arm));
			stage.camera.blend(() => {
				const look = stage.ball.position.clone();
				look.x *= 0.5;
				look.y = clamp(look.y, 1.1, 2.45);
				return { pos: from, look, fov: lens(10, from.distanceTo(look)), stiff: 8 };
			});
			let t = 0;
			await clock.each((dt) => {
				t += dt;
				const p = stage.ball.position;
				stage.world.setFocus(p.x, p.z, 14);
				return t > 1.9 || (t > 0.85 && stage.arena.speed < 4);
			});
			this.radar(s, false);
			return this.finishBall();
		}
		const path = flight(newBall({ x: at.x, y: Math.max(at.y, BALL_R + 0.02), z: at.z }, v));
		const [x, y, z] = this.mainAt(s.arm);
		const ball = () => stage.ball.position;
		const from: [number, number, number] =
			this.batCam === "batter" && v.z < 0 ? [1.4 * s.side, 4.6, 21] : [x + 3 * s.arm, y + 1.5, z];
		stage.camera.cut(
			shots.follow(from, ball, () => ({ width: 17 })),
			this.batCam === "batter" ? 0 : 0.3,
		);
		this.wander(s, 0);
		// A dribble into the off side does not need as long as a six.
		const length = clamp(0.9 + speed / 14, 1.2, WATCH);
		let t = 0;
		let bounce = 0;
		await clock.each((gdt, dt) => {
			clock.scale = damp(clock.scale, 1, 9, dt);
			t += gdt;
			along(path, t, stage.ball.position);
			while ((path.bounces[bounce]?.t ?? Number.POSITIVE_INFINITY) <= t) {
				const hit = path.bounces[bounce++];
				if (hit && hit.speed > 5) audio.sfx("bounce", clamp(hit.speed / 40, 0.1, 0.5));
			}
			const p = stage.ball.position;
			stage.world.setFocus(clamp(p.x, -74, 74), clamp(p.z, -76, 76), 16);
			this.radar(s, true, undefined, p);
			return t >= length;
		});
		this.radar(s, false);
		return this.finishBall();
	}

	protected override async missed(...x: Parameters<Director["missed"]>): Promise<RecordOutcome> {
		this.report(x[2]);
		return super.missed(...x);
	}
	/** Nobody appeals in the nets. */
	protected override async decide() {
		await this.clock.wait(0.5);
		return { out: false, checked: false };
	}
	protected override async thirdUmpire() {
		return false;
	}
	protected override cheer() {}

	/** Nothing goes in the scorebook. */
	protected override async finishBall(): Promise<RecordOutcome> {
		this.clock.scale = 1;
		this.hud.hints(undefined);
		this.stage.recorder.stop();
		await this.beat(0.35);
		return NOTHING;
	}
}
