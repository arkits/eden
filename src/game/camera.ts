import * as THREE from "three";
import { clamp, DEG, damp, lerp, smoothstep, type Vec3, wrapAngle } from "../core/math.ts";
import type { World } from "../render/world.ts";
import { ROPE_X, ROPE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { LANE } from "../sim/boundary.ts";

export interface View {
	pos: THREE.Vector3;
	look: THREE.Vector3;
	/** Vertical field of view for a 16:9 picture. */
	fov: number;
	/** How quickly the operator follows, per second. */
	stiff?: number;
	/** Focus here with a shallow depth of field. */
	focus?: THREE.Vector3;
	/** Carried on a shoulder rather than a tripod. 1 is a slight, natural wobble. */
	handheld?: number;
	/** Radians the picture leans, positive when the horizon climbs to the right. */
	roll?: number;
}
export type Shot = (t: number, dt: number) => View;

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Vertical field of view that shows `width` metres across a 16:9 picture at this distance. */
export const lens = (width: number, distance: number) => (2 * Math.atan((width * 9) / 32 / distance)) / DEG;

/** Metres from a point to the rope along a heading. */
export function toRope(at: { x: number; z: number }, heading: number, alley = false) {
	if (alley) {
		const distance = (p: number, d: number, edge: number) =>
			Math.abs(d) < 1e-8 ? Infinity : (Math.sign(d) * edge - p) / d;
		return Math.max(0, Math.min(distance(at.x, Math.sin(heading), LANE.x), distance(at.z, Math.cos(heading), LANE.z)));
	}
	const [x, z] = [Math.sin(heading) / ROPE_X, Math.cos(heading) / ROPE_Z];
	const [px, pz] = [at.x / ROPE_X, at.z / ROPE_Z];
	const [a, b, c] = [x * x + z * z, px * x + pz * z, px * px + pz * pz - 1];
	return (Math.sqrt(Math.max(0, b * b - a * c)) - b) / a;
}

/**
 * How much of a picture `width` metres across at its subject other people take up: 0 with nobody else in it. Anyone in
 * front of the subject or near them counts in full, and those far behind, small and out of focus, for less.
 */
export function crowding(
	lens: { x: number; z: number },
	at: { x: number; z: number },
	width: number,
	people: readonly { x: number; z: number }[],
) {
	const d = Math.hypot(at.x - lens.x, at.z - lens.z);
	const [x, z] = [(at.x - lens.x) / d, (at.z - lens.z) / d];
	let sum = 0;
	for (const p of people) {
		const along = (p.x - lens.x) * x + (p.z - lens.z) * z;
		if (along < 0.5) continue;
		const off = Math.abs((p.x - lens.x) * z - (p.z - lens.z) * x);
		// Half the picture where they stand, and an arm's length for whoever is only partly in it.
		if (off < ((width / 2) * along) / d + 0.7) sum += 1 / (1 + Math.max(0, along - d) / 15);
	}
	return sum;
}

/** Whichever of these positions is most nearly side on to a hit, and not behind where it comes down. */
export function acrossFrom<T extends readonly [number, number, number]>(
	places: readonly T[],
	from: { x: number; z: number },
	to: { x: number; z: number },
): T {
	const [dx, dz] = [to.x - from.x, to.z - from.z];
	const cost = ([x, , z]: T) => {
		const [px, pz] = [x - (from.x + to.x) / 2, z - (from.z + to.z) / 2];
		const along = (px * dx + pz * dz) / (Math.hypot(px, pz) * Math.hypot(dx, dz) || 1);
		return Math.abs(along) + along * 0.3;
	};
	return places.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

type Table = readonly (readonly [at: number, value: number])[];
/** Read a table of [time, value] pairs, holding the ends. */
export function curve(table: Table, t: number) {
	const next = table.findIndex(([at]) => at > t);
	const b = table.at(next) as Table[number];
	const a = next > 0 ? (table[next - 1] as Table[number]) : b;
	return a === b ? b[1] : lerp(a[1], b[1], (t - a[0]) / (b[0] - a[0]));
}

/** Seconds until the ball leaves the hand, then until it reaches the bat, once it is on its way. */
export interface Moment {
	toRelease: number;
	toBat?: number;
}
/** How far the end-on replay has got: the share of the ball's flight gone by, and seconds since it was dead or away. */
export interface EndOnClock {
	flight: number;
	past: number;
}
/**
 * Metres across the striker, and where the camera looks along the pitch, by seconds from release. A third closer than
 * television, where the picture is seen on a bigger screen.
 */
const RUN_UP: Table = [
	[-3.2, 16],
	[-1.3, 13.8],
	[-0.35, 11.4],
	[0, 9.8],
];
const RUN_UP_LOOK: Table = [
	[-3.2, -5],
	[-1.3, -1.8],
	[-0.35, 1.4],
	[0, 3],
];
/**
 * Metres the main camera shows across the striker, by seconds from the ball reaching the bat. Pace and spin end where
 * television does, from a closer start. The camera of a player with the bat holds still, so it is not here.
 * A player aiming the ball needs the most of the pitch.
 */
export const PUSH = {
	pace: [
		[-0.6, 9.4],
		[-0.4, 9.2],
		[-0.2, 8.7],
		[0, 7.9],
		[0.2, 6.7],
		[0.3, 6.2],
	],
	spin: [
		[-1, 9.4],
		[-0.6, 8.8],
		[-0.4, 8.2],
		[-0.2, 7.2],
		[0, 5.7],
		[0.2, 4.3],
		[0.3, 4.2],
	],
	aiming: [[0, 11.7]],
} satisfies Record<string, Table>;
export type Push = keyof typeof PUSH | "batting";
/** The rig trails its target by about this many seconds during a delivery. */
const LAG = 1 / 18;

type Standing = readonly { x: number; z: number }[];

/**
 * The lowest part of the bowler worth showing as the ball leaves the hand, in metres up and along: their knees, or
 * their hips from a camera as near as the one in the alley. Then where a short ball pitches.
 */
const bowlerFrom = (away: number) => ({ y: away < 50 ? 0.85 : 0.6, z: -8.5 });
const PITCHED = { y: 0, z: -1.6 };
/** The top of a raised bat, and a keeper standing back in a crouch. */
const BEYOND = [
	{ y: 2.3, z: 9 },
	{ y: 1.4, z: 22 },
];
/** The top of a slip's cap, and how far out the slips stand who are worth keeping in the picture. */
const SLIP = { y: 1.72, x: 6.5 };
/** How far a gantry looks down, in metres of height per metre away, before the run-up needs a wider picture. */
const STEEP = 0.117;
/**
 * Keep the length in the picture, `from` just above the score to the raised bat, the keeper and the slips, wherever the
 * camera stands. High gantries look down on more of it. `on` is how much this counts.
 */
function lengthwise(w: View, field: Standing, on: number, from = PITCHED): View {
	const down = (p: { y: number; z: number }) => Math.atan2(w.pos.y - p.y, p.z - w.pos.z) / DEG;
	const near = down(from);
	const slips = field.filter((f) => f.z > STUMPS_Z && Math.abs(f.x) < SLIP.x).map(({ z }) => ({ y: SLIP.y, z }));
	const fov = Math.max(w.fov, (near - Math.min(...[...BEYOND, ...slips].map(down))) / 0.82);
	const y = w.pos.y - Math.tan((near - 0.35 * fov) * DEG) * (w.look.z - w.pos.z);
	w.fov = lerp(w.fov, fov, on);
	w.look.y = lerp(w.look.y, y, on);
	return w;
}

/** The furthest the main camera turns from the striker towards the slips, in metres at the striker. */
const ASIDE = 1.5;
/** Metres either side of the middle of a crouching slip, elbows and all. */
const ELBOWS = 0.75;
/**
 * Turn towards the slips by just enough to show the widest one whole. Someone too wide for that would only drag the
 * striker over, so they don't count. `on` is how much this does.
 */
function aside(w: View, field: Standing, on: number): View {
	const half = Math.atan((Math.tan((w.fov * DEG) / 2) * 16) / 9);
	const bearing = (x: number, z: number) => Math.atan2(x - w.pos.x, z - w.pos.z);
	const straight = bearing(w.look.x, w.look.z);
	let turn = 0;
	for (const { x, z } of field) {
		if (z < STUMPS_Z) continue;
		const side = Math.sign(x);
		const over = (bearing(x + side * ELBOWS, z) - straight) * side - half;
		if (over > Math.abs(turn) && over * (8.8 - w.pos.z) < ASIDE) turn = over * side;
	}
	w.look.x += Math.tan(turn) * (w.look.z - w.pos.z) * on;
	return w;
}

/**
 * The main camera behind the bowler's arm at one moment of a delivery, `past` seconds after the ball reached the bat.
 * `field` is where the fielders stand, and any slips among them stay in the picture until then.
 */
export function mainView(
	pos: [number, number, number],
	{ toRelease, toBat }: Moment,
	push: Push,
	past = 0,
	field: Standing = [],
): View {
	const p = v(...pos);
	const away = p.distanceTo(v(0, 0, 8.8));
	// A zoom or a tilt as the ball leaves the hand makes it hard to pick up. A player batting gets one still picture,
	// as close as it can be with the bowler's action in it.
	if (push === "batting")
		return aside(lengthwise({ pos: p, look: v(0, 0, 3), fov: 0, stiff: 18 }, field, 1, bowlerFrom(away)), field, 1);
	if (toBat === undefined) {
		const close = smoothstep(1.3, 0, toRelease);
		const wider = lerp(Math.max(1, p.y / Math.abs(8.8 - p.z) / STEEP), 1, close);
		const w = lengthwise(
			{
				pos: p,
				look: v(0, 0.75, curve(RUN_UP_LOOK, -toRelease)),
				fov: lens(curve(RUN_UP, -toRelease) * wider, away),
				// Ease back as the run-up starts, then keep up with the bowler.
				stiff: toRelease > 1.3 ? 2.5 : 13,
			},
			field,
			close,
		);
		return aside(w, field, close);
	}
	const at = past - toBat;
	const down = smoothstep(-0.6, 0.05, at);
	// The whole length for a player aiming, until the ball has gone.
	const z = push === "aiming" ? 3 + down + 4.5 * smoothstep(0, 0.3, at) : lerp(3, 8.5, down);
	const w = { pos: p, look: v(0, lerp(0.75, 1.05, down), z), fov: lens(curve(PUSH[push], at), away), stiff: 18 };
	if (push === "aiming") return w;
	const before = 1 - down;
	return aside(lengthwise(w, field, before), field, before);
}

/** Move long lenses and orbiting replay cameras in front of the shopfronts.
 * Keep the subject and projected size fixed as the camera moves up the sightline. */
export function laneView(view: View): View {
	const { pos, look, fov } = view;
	if (Math.abs(pos.x) <= 6.95 && Math.abs(pos.z) <= 25.3) return view;
	const target = v(clamp(look.x, -6.4, 6.4), look.y, clamp(look.z, -24, 24));
	const back = pos.clone().sub(target);
	const limit = (d: number, at: number, edge: number) => (d === 0 ? 1 : (Math.sign(d) * edge - at) / d);
	const k = Math.min(1, limit(back.x, target.x, 6.95), limit(back.z, target.z, 25.3));
	return {
		...view,
		pos: target.clone().addScaledVector(back, k),
		look,
		fov: Math.min(72, (2 * Math.atan(Math.tan((fov * DEG) / 2) / k)) / DEG),
	};
}

/** A broadcast gallery: cuts between shots, and operates each one with a little human lag. */
export class CameraRig {
	private readonly world: World;
	street = false;
	private shot: Shot;
	private t = 0;
	private fresh = true;
	private readonly look = v(0, 0, 0);
	private fov = 20;
	private focus?: THREE.Vector3;
	private shakeLevel = 0;
	private clock = 0;
	private next?: { shot: Shot; at: number; cut: boolean };
	/** Leave out camera shake. */
	steady = false;
	/** Replays come from cameras on tripods. A wobble at full speed would look wrong over slow motion. */
	tripod = false;

	constructor(world: World) {
		this.world = world;
		this.shot = () => ({ pos: v(-43, 36, 63), look: v(0, 5, -9), fov: 50 });
	}

	/** Cut to another camera, at once or after staying on this one for a moment. */
	cut(shot: Shot, hold = 0) {
		if (hold) {
			this.next = { shot, at: this.t + hold, cut: true };
			return;
		}
		this.next = undefined;
		this.shot = shot;
		this.t = 0;
		this.fresh = true;
	}
	/** Change the framing without a cut, so the operator pans across, after holding the old one for a moment. */
	blend(shot: Shot, hold = 0) {
		this.next = { shot, at: this.t + hold, cut: false };
	}
	/** Remember this picture and whatever was coming next. Call what this returns to carry on from there. */
	keep(): () => void {
		const { shot, t, fresh, fov, focus, shakeLevel, clock, next } = this;
		const cam = this.world.camera;
		const [at, turned, look] = [cam.position.clone(), cam.quaternion.clone(), this.look.clone()];
		return () => {
			Object.assign(this, { shot, t, fresh, fov, focus, shakeLevel, clock, next });
			this.look.copy(look);
			cam.position.copy(at);
			cam.quaternion.copy(turned);
		};
	}
	shake(level: number) {
		if (this.steady) return;
		this.shakeLevel = Math.max(this.shakeLevel, level);
	}

	update(dt: number) {
		this.t += dt;
		this.clock += dt;
		if (this.next && this.t >= this.next.at) {
			this.shot = this.next.shot;
			this.fresh ||= this.next.cut;
			this.t = 0;
			this.next = undefined;
		}
		const cam = this.world.camera;
		const shot = this.shot(this.t, dt);
		const w = this.street ? laneView(shot) : shot;
		const k = this.fresh ? 1e6 : (w.stiff ?? 7);
		// Focus is pulled from one subject to the next over a third of a second or so.
		if (this.fresh || !w.focus || !this.focus) this.focus = w.focus?.clone();
		else this.focus.lerp(w.focus, 1 - Math.exp(-8 * dt));
		this.fresh = false;
		cam.position.set(
			damp(cam.position.x, w.pos.x, k, dt || 1),
			damp(cam.position.y, w.pos.y, k, dt || 1),
			damp(cam.position.z, w.pos.z, k, dt || 1),
		);
		this.look.set(
			damp(this.look.x, w.look.x, k, dt || 1),
			damp(this.look.y, w.look.y, k, dt || 1),
			damp(this.look.z, w.look.z, k, dt || 1),
		);
		this.fov = damp(this.fov, w.fov, k, dt || 1);
		// Hand-held life and shake, scaled to the lens so long shots do not wobble more.
		const c = this.clock;
		const sway = this.fov * 0.00006 * cam.position.distanceTo(this.look);
		const sh = this.shakeLevel * this.shakeLevel * cam.position.distanceTo(this.look) * this.fov * 0.00035;
		this.shakeLevel = Math.max(0, this.shakeLevel - dt * 2.6);
		const aim = this.look.clone();
		aim.x += Math.sin(c * 0.9) * sway + Math.sin(c * 61) * sh;
		aim.y += Math.sin(c * 1.27 + 2) * sway * 0.7 + Math.sin(c * 73 + 1) * sh;
		cam.lookAt(aim);
		if (w.roll) cam.rotateZ(-w.roll);
		if (w.handheld && !this.steady && !this.tripod) {
			// Breathing and weight shifts, with a faint tremor on top. In radians for a 34 degree lens,
			// so that a longer lens wobbles by the same amount in the picture.
			const h = w.handheld * (this.fov / 34);
			cam.rotateY(
				(Math.sin(c * 5.3) * 0.0042 + Math.sin(c * 8.9 + 1.3) * 0.0021 + Math.sin(c * 37 + 0.4) * 0.0006) * h,
			);
			cam.rotateX((Math.sin(c * 6.7 + 2.1) * 0.0036 + Math.sin(c * 11.3) * 0.0019 + Math.sin(c * 43) * 0.0006) * h);
			cam.rotateZ((Math.sin(c * 4.1 + 0.7) * 0.0045 + Math.sin(c * 7.9 + 2.6) * 0.002) * h);
		}
		// Tall or narrow windows keep the same width in shot instead of cropping the players.
		const wide = clamp(1.5 / cam.aspect, 1, 2.6);
		cam.fov = (2 * Math.atan(Math.tan((this.fov * Math.PI) / 360) * wide) * 180) / Math.PI;
		// Nothing stands close to a long lens. Starting further out keeps enough depth for the folds of a shirt far away.
		const long = 1 - smoothstep(12, 25, this.fov);
		cam.near = clamp(cam.position.distanceTo(this.look) * 0.06 * long, 0.12, 5);
		cam.updateProjectionMatrix();
		cam.updateMatrixWorld();
		this.world.setDof(this.focus);
	}
}

type At = () => THREE.Vector3;

/** What to keep in the picture along with the ball. */
export interface Framing {
	subject?: THREE.Vector3;
	/** Metres across once the operator has settled on it. */
	width: number;
	/** Metres to look above the ball. */
	up?: number;
}
/** The second camera's width across the striker, by seconds since the cut to it. */
const OPEN: Table = [
	[0, 22],
	[0.8, 29],
];

/**
 * With the ball way up there, tilt and widen until the bottom of the picture still has the stands in it. A small ball on
 * plain sky could be going anywhere. Moves `look`, and returns the field of view.
 */
function skier(pos: THREE.Vector3, look: THREE.Vector3, fov: number, ball: THREE.Vector3) {
	const [x, z] = [look.x - pos.x, look.z - pos.z];
	const flat = Math.hypot(x, z);
	const tilt = Math.atan2(look.y - pos.y, flat);
	const half = (fov * DEG) / 2;
	// The front rows, which every ground has.
	const stands = Math.atan2(STANDS.y - pos.y, toRope(pos, Math.atan2(x, z)) + STANDS.back);
	const up = Math.atan2(ball.y - pos.y, Math.hypot(ball.x - pos.x, ball.z - pos.z));
	const low = Math.min(tilt - half, stands);
	const high = Math.max(tilt + half * TOP, up);
	const wide = Math.min((high - low) / (1 + TOP), 23 * DEG);
	// Past the widest there is, the ball matters more.
	look.y = pos.y + Math.tan(high - wide * TOP) * flat;
	return (wide * 2) / DEG;
}
/** Metres up, and back from the rope, to seats that show at the bottom of the picture. */
const STANDS = { y: 8, back: 25 };
/** How far up the top half of the picture a ball may go. */
const TOP = 0.84;

export const shots = {
	laneCrowd(side: number): Shot {
		return shots.glide(
			[-2 * side, 1.6, 12 * side],
			[-2 * side, 1.95, 16 * side],
			[8.6 * side, 1.35, 17 * side],
			[8.6 * side, 1.35, 21 * side],
			22,
			4,
		);
	},
	laneScreen(side: number): Shot {
		return shots.glide([-2 * side, 5, 1], [-5 * side, 3, 3], [9 * side, 9, 0], [9 * side, 8.6, 0], 27, 4);
	},
	/**
	 * The classic gantry shot from behind the bowler's arm. It tightens as the bowler runs in, then pushes in on the
	 * striker as the ball arrives. A ball that beats the bat is followed through to the keeper.
	 */
	end(
		pos: [number, number, number],
		moment: () => Moment,
		push: Push,
		ball: At,
		{ mark, field }: { mark?: () => number; field?: () => Standing } = {},
	): Shot {
		let past = 0;
		return (_, dt) => {
			const m = moment();
			past = m.toBat === 0 ? past + dt : 0;
			const w = mainView(pos, m, push, past + LAG, field?.());
			// In the alley the bowler starts just a few metres from the camera.
			// Open up enough to keep both the run-up and the striker in frame.
			if (mark && push !== "batting" && m.toBat === undefined) {
				const near = Math.atan2(w.pos.y, Math.max(1, mark() - w.pos.z));
				const far = Math.atan2(w.pos.y - 2.3, 9 - w.pos.z);
				const k = smoothstep(0, 0.7, m.toRelease);
				w.fov = lerp(w.fov, Math.max(w.fov, ((near - far) / DEG) * 1.45), k);
				w.look.y = lerp(w.look.y, w.pos.y - (w.look.z - w.pos.z) * Math.tan((near + far) * 0.5), k);
				w.stiff = 12;
			}
			w.look.z += past && clamp(ball().z - 9.5, 0, 14) * 0.5;
			return w;
		};
	},
	/** The same camera held still, with the batter's half of the pitch filling the picture. */
	still(pos: [number, number, number]): Shot {
		return () => mainView(pos, { toRelease: 0, toBat: 0 }, "aiming");
	},
	/** Over the batter's shoulder. */
	batter(side: number): Shot {
		return () => ({ pos: v(1.0 * side, 2.55, 17.2), look: v(0.1 * side, 0.55, -4), fov: 30, stiff: 6 });
	},
	/**
	 * Follow the ball from a fixed position in the stands: wide at first, wider still while the operator finds the
	 * ball, then in on it and whatever else matters.
	 */
	follow(pos: [number, number, number], ball: At, framing: () => Framing): Shot {
		const p = v(...pos);
		const away = Math.max(12, p.distanceTo(v(0, 0, 8.8)));
		const last = v(0, 0, 0);
		const speed = v(0, 0, 0);
		const lead = v(0, 0, 0);
		let other: THREE.Vector3 | undefined;
		let on = 0;
		let settled = 0;
		let up = 0;
		return (t, dt) => {
			const b = ball();
			if (t > dt * 1.5) speed.lerp(last.sub(b).divideScalar(-dt).clampLength(0, 45), 1 - Math.exp(-10 * dt));
			last.copy(b);
			const f = framing();
			settled = damp(settled || f.width, f.width, 2.2, dt);
			up = damp(up, f.up ?? 0, 2.2, dt);
			on = damp(on, f.subject ? 1 : 0, 2.2, dt);
			// Slide from one subject to the next. When the last one goes, the camera comes back to the ball.
			if (f.subject) other = other ? other.lerp(f.subject, 1 - Math.exp(-3 * dt)) : f.subject.clone();
			// Lead the ball by about as much as the rig trails.
			const look = b.clone().addScaledVector(speed, 0.07);
			look.y = Math.max(0.6, look.y);
			let width = settled + clamp(b.y, 0, 25);
			if (other) {
				lead.subVectors(other, b).setY(0);
				width = Math.max(width, Math.min(34, lead.length() * 1.5) * on);
				// Never so far over that the ball leaves the picture.
				look.addScaledVector(lead.multiplyScalar(0.45).clampLength(0, width * 0.36), on);
				look.y = lerp(look.y, 0.8, 0.45 * on);
			}
			const wide = lens(curve(OPEN, t), away);
			const close = lens(width, p.distanceTo(look));
			const fov = clamp(wide * (close / wide) ** Math.max(smoothstep(1.3, 3.2, t), on * 0.9), 2, 46);
			// A high ball stays in the upper part of the picture, with the ground it is coming down to below.
			look.y += up - smoothstep(4, 14, b.y) * 0.44 * Math.tan((fov * DEG) / 2) * p.distanceTo(look);
			return { pos: p, look, fov: skier(p, look, fov, b), stiff: 9 };
		};
	},
	/**
	 * A long lens on a tripod at the boundary. The background goes flat, large and soft. `span` is the height of the
	 * picture at the subject in metres, and the subject's head sits `drop` metres above the middle.
	 */
	long(subject: At, from: [number, number, number], span: number, drop = 0.22 * span): Shot {
		const pos = v(...from);
		const pace = v(0, 0, 0);
		const step = v(0, 0, 0);
		let last: THREE.Vector3 | undefined;
		let y = 0;
		const stiff = 4;
		return (t, dt) => {
			const s = subject().clone();
			step.subVectors(s, last ?? s).divideScalar(dt || 1);
			// Anything faster is a jump to another place, not a run.
			if (step.lengthSq() < 144) pace.lerp(step, 1 - Math.exp(-6 * dt));
			// Pan with them, but do not nod along with every step.
			// Someone who stands up or goes down is followed sooner, before they leave the picture.
			y = last ? damp(y, s.y, 2.5 + (14 * Math.abs(s.y - y)) / span, dt) : s.y;
			last = s;
			// Lead a moving subject by as much as the operator lags, and drift across slowly.
			const look = s.clone().addScaledVector(pace, 1 / stiff);
			const d = pos.distanceTo(s);
			const drift = (span * 0.022 * (t - 1.2)) / d;
			look.x += (pos.z - s.z) * drift;
			look.z -= (pos.x - s.x) * drift;
			look.y = y - drop;
			return {
				pos,
				look,
				fov: lens(((span * 16) / 9) * (1 - Math.min(t, 4) * 0.012), d),
				stiff,
				focus: s,
				handheld: 0.3,
			};
		};
	},
	/** The same shot, with the focus pulled through the subject to the background after `at` seconds. */
	pullFocus(shot: Shot, at: number): Shot {
		return (t, dt) => {
			const w = shot(t, dt);
			return t < at ? w : { ...w, focus: w.look.clone().sub(w.pos).multiplyScalar(2.2).add(w.pos) };
		};
	},
	/**
	 * End-on replay on a long lens beside the main camera: the bowler head to toe through the action, across to the
	 * batter with the ball, all of them through the stroke, then up to their face. `now` counts seconds of recorded time.
	 */
	endOn(pos: [number, number, number], who: { bowler: At; batter: At; face: At }, now: () => EndOnClock): Shot {
		const p = v(...pos);
		return () => {
			const { flight, past } = now();
			const across = smoothstep(0.08, 0.95, flight);
			const up = smoothstep(0.12, 0.5, past);
			// Room above the bowler for the arm coming over, and round the batter for the bat and the stumps.
			const look = who
				.bowler()
				.setY(1.3)
				.lerp(who.batter().setY(1), across)
				.lerp(who.face().setY(who.face().y - 0.2), up);
			// Wider on the way, which keeps the ball in as it pitches short of the batter.
			const tall = lerp(lerp(3, 2.35, across) + 0.6 * Math.sin(Math.PI * across), 1.45, up);
			return { pos: p, look, fov: lens((tall * 16) / 9, p.distanceTo(look)), stiff: 16, focus: look };
		};
	},
	/** Along the rows of the crowd, from across the rope. `deg` is the way round the ground. */
	crowd(deg: number, turn: 1 | -1): Shot {
		const at = (a: number, r: number, y: number) =>
			v(Math.cos(a * DEG) * (ROPE_X + r), y, Math.sin(a * DEG) * (ROPE_Z + r));
		const pos = at(deg, -36, 2.4);
		return (t) => ({ pos, look: at(deg + turn * (t - 1) * 0.55, 14, 4), fov: 4.8, stiff: 1e5 });
	},
	/** Low beside the rope. With `after` it then whips round to follow the ball, `gone` seconds after the stroke. */
	low(from: [number, number, number], at: At, width: number, after?: { ball: At; gone: () => number }): Shot {
		const pos = v(...from);
		return () => {
			const look = at().clone();
			const k = after ? smoothstep(0.1, 0.5, after.gone()) : 0;
			let across = width;
			if (after && k > 0) {
				const b = after.ball();
				look.lerp(b, k).setY(Math.max(1, look.y));
				across = lerp(width, 15 + clamp(b.y, 0, 25), k);
			}
			return { pos, look, fov: lens(across, pos.distanceTo(look)), stiff: 14, focus: k < 0.5 ? look : undefined };
		};
	},
	/** Find something small and far away, then zoom right in on it. */
	crash(pos: THREE.Vector3, at: THREE.Vector3, wide: number, tight: number): Shot {
		const d = pos.distanceTo(at);
		return (t) => {
			const k = smoothstep(0.4, 1.7, t);
			return { pos, look: at, fov: lens(wide * (tight / wide) ** k, d), stiff: 12, focus: at, handheld: 0.4 };
		};
	},
	/**
	 * Players coming out: a wide lens at thigh height, carried backwards in front of them, with the boards and
	 * the stands climbing behind. `from` is where they set off and `heading` the way they walk.
	 */
	walkOut(
		from: { x: number; z: number },
		heading: number,
		o: { dist: number; pace: number; tilt?: number; fov?: number; roll?: number },
	): Shot {
		const { dist, pace, tilt = 0.12, fov = 46, roll = 0 } = o;
		const ahead = v(Math.sin(heading), 0, Math.cos(heading));
		return (t) => {
			const pos = v(from.x, 0.85, from.z).addScaledVector(ahead, dist + pace * t);
			const look = pos
				.clone()
				.addScaledVector(ahead, -10)
				.setY(pos.y + tilt * 10);
			return { pos, look, fov, stiff: 1e5, handheld: 0.7, roll };
		};
	},
	/** A flight seen from the stands, widening to keep in everything the ball has done so far. `gone` runs from 0 to 1. */
	flight(from: [number, number, number], path: readonly Vec3[], gone: () => number): Shot {
		const pos = v(...from);
		const start = path[0] as Vec3;
		// Angles from the lens: straight ahead is the batter, whose feet are in the picture throughout.
		const ahead = Math.atan2(start.x - pos.x, start.z - pos.z);
		const angles = [{ ...start, y: 0 }, ...path].map((p) => {
			const flat = Math.hypot(p.x - pos.x, p.z - pos.z);
			return [wrapAngle(Math.atan2(p.x - pos.x, p.z - pos.z) - ahead), Math.atan2(p.y - pos.y, flat)] as const;
		});
		const middle = (list: number[]) => {
			const [lo, hi] = [Math.min(...list), Math.max(...list)];
			return [(lo + hi) / 2, (hi - lo) / 2] as const;
		};
		return () => {
			const seen = angles.slice(0, 2 + Math.round(gone() * (path.length - 1)));
			const [yaw, across] = middle(seen.map((a) => a[0]));
			const [tilt, up] = middle(seen.map((a) => a[1]));
			const look = v(Math.sin(ahead + yaw), Math.tan(tilt), Math.cos(ahead + yaw))
				.multiplyScalar(60)
				.add(pos);
			const half = Math.max(Math.tan(up), (Math.tan(Math.min(across, 1.2)) * 9) / 16) * 1.25;
			return { pos, look, fov: clamp((2 * Math.atan(half)) / DEG, 16, 80), stiff: 12 };
		};
	},
	fixed(pos: [number, number, number], look: At | [number, number, number], fov: number, dof = false): Shot {
		return () => {
			const l = typeof look === "function" ? look().clone() : v(...look);
			return { pos: v(...pos), look: l, fov, stiff: 9, focus: dof ? l : undefined };
		};
	},
	/** Slow glide between two points. */
	glide(
		a: [number, number, number],
		b: [number, number, number],
		look: [number, number, number],
		look2: [number, number, number],
		fov: number,
		seconds: number,
	): Shot {
		return (t) => {
			const k = smoothstep(0, 1, clamp(t / seconds, 0, 1)) * 0.6 + clamp(t / seconds, 0, 1) * 0.4;
			return { pos: v(...a).lerp(v(...b), k), look: v(...look).lerp(v(...look2), k), fov, stiff: 1e5 };
		};
	},
}; // prettier-ignore
