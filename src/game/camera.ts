import * as THREE from "three";
import { clamp, DEG, damp, lerp, smoothstep } from "../core/math.ts";
import type { World } from "../render/world.ts";
import { ROPE_X, ROPE_Z } from "../sim/ballistics.ts";

export interface View {
	pos: THREE.Vector3;
	look: THREE.Vector3;
	/** Vertical field of view for a 16:9 picture. */
	fov: number;
	/** How quickly the operator follows, per second. */
	stiff?: number;
	/** Focus here with a shallow depth of field. */
	focus?: THREE.Vector3;
	/** How soft everything out of focus goes. */
	blur?: number;
	/** Carried on a shoulder rather than a tripod. 1 is a slight, natural wobble. */
	handheld?: number;
	/** Radians the picture leans, positive when the horizon climbs to the right. */
	roll?: number;
}
export type Shot = (t: number, dt: number) => View;

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Seconds until the ball leaves the hand, then how far it has come on its way to the bat, 0 to 1. */
export interface Moment {
	toRelease: number;
	flight: number;
}
/** Tightest the main camera gets, in degrees. A player with the bat needs to see where the ball pitches. */
export const TIGHT = { watching: 3, batting: 4.2 };
/** The operator's zoom before release, measured from television: seconds to go, angle, and where it looks along the pitch. */
const ZOOM = [
	[3.2, 8, -6.2],
	[1.3, 7, -2.5],
	[0.35, 5.7, 0.8],
	[0, 4.8, 3],
] as const;

/** The main camera behind the bowler's arm at one moment of a delivery. */
export function mainView(pos: [number, number, number], { toRelease, flight }: Moment, tight = TIGHT.watching): View {
	const i = clamp(ZOOM.findIndex(([t]) => toRelease >= t) - 1, 0, ZOOM.length - 2);
	const [a, b] = [ZOOM[i], ZOOM[i + 1]] as [(typeof ZOOM)[number], (typeof ZOOM)[number]];
	const k = clamp((a[0] - toRelease) / (a[0] - b[0]), 0, 1);
	// Tight on the batter, or on the whole of their half of the pitch.
	const end = tight < 4 ? 8.5 : 4;
	return {
		pos: v(...pos),
		look: v(0, lerp(0.75, 1.05, flight), lerp(lerp(a[2], b[2], k), end, flight)),
		fov: lerp(lerp(a[1], b[1], k), tight, flight),
		// Ease back as the run-up starts, then keep up with the ball.
		stiff: toRelease > 1.3 ? 2.5 : 13,
	};
}

/** A broadcast gallery: cuts between shots, and operates each one with a little human lag. */
export class CameraRig {
	private readonly world: World;
	private shot: Shot;
	private t = 0;
	private fresh = true;
	private readonly look = v(0, 0, 0);
	private fov = 20;
	private focus?: THREE.Vector3;
	private shakeLevel = 0;
	private clock = 0;
	private next?: { shot: Shot; at: number };
	/** Leave out camera shake. */
	steady = false;
	/** Replays come from cameras on tripods. A wobble at full speed would look wrong over slow motion. */
	tripod = false;

	constructor(world: World) {
		this.world = world;
		this.shot = () => ({ pos: v(-43, 36, 63), look: v(0, 5, -9), fov: 50 });
	}

	cut(shot: Shot) {
		this.next = undefined;
		this.shot = shot;
		this.t = 0;
		this.fresh = true;
	}
	/** Change the framing without a cut, so the operator pans across, after holding the old one for a moment. */
	blend(shot: Shot, hold = 0) {
		this.next = { shot, at: this.t + hold };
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
			this.t = 0;
			this.next = undefined;
		}
		const cam = this.world.camera;
		const w = this.shot(this.t, dt);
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
		// Hand-held life, scaled to the lens so long shots do not wobble.
		const c = this.clock;
		const sway = this.fov * 0.00006 * cam.position.distanceTo(this.look);
		const sh = this.shakeLevel * this.shakeLevel * cam.position.distanceTo(this.look) * 0.004;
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
		cam.updateProjectionMatrix();
		cam.updateMatrixWorld();
		this.world.setDof(this.focus, w.blur ?? 3.4);
	}
}

type At = () => THREE.Vector3;

/** Field of view, in degrees, that fits `span` metres at a distance. */
export const angleOf = (span: number, distance: number) => (2 * Math.atan(span / 2 / distance) * 180) / Math.PI;

export const shots = {
	/** The classic gantry shot from behind the bowler's arm, zooming in with the ball. */
	end(pos: [number, number, number], moment: () => Moment, tight?: number): Shot {
		return () => mainView(pos, moment(), tight);
	},
	/** The same camera held still, with the batter's half of the pitch filling the picture. */
	still(pos: [number, number, number]): Shot {
		return () => mainView(pos, { toRelease: 0, flight: 1 }, TIGHT.batting);
	},
	/** Over the batter's shoulder. */
	batter(side: number): Shot {
		return () => ({ pos: v(1.0 * side, 2.55, 17.2), look: v(0.1 * side, 0.55, -4), fov: 30, stiff: 6 });
	},
	/** Follow the ball from a fixed position in the stands, snapping out to `wide` metres around it. */
	follow(pos: [number, number, number], ball: At, subject?: () => THREE.Vector3 | undefined, wide = 15): Shot {
		const p = v(...pos);
		let zoom = 0;
		return (t, dt) => {
			const b = ball();
			const s = subject?.();
			zoom = damp(zoom, s ? 1 : 0, 2.2, dt);
			const look = s ? b.clone().lerp(s.clone().setY(0.8), 0.45) : b.clone();
			look.y = Math.max(0.6, look.y * 0.86);
			const d = p.distanceTo(look);
			// Tightening on the fielder.
			const span = lerp(wide + clamp(b.y * 0.55, 0, 14), 7.6, zoom);
			return { pos: p, look, fov: clamp(angleOf(span, d), 5, 46), stiff: t < 0.4 ? 14 : 7.5 };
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
		const stiff = 4;
		return (t, dt) => {
			const s = subject().clone();
			step.subVectors(s, last ?? s).divideScalar(dt || 1);
			// Anything faster is a jump to another place, not a run.
			if (step.lengthSq() < 144) pace.lerp(step, 1 - Math.exp(-6 * dt));
			last = s;
			// Lead a moving subject by as much as the operator lags, and drift across slowly.
			const look = s.clone().addScaledVector(pace, 1 / stiff);
			const d = pos.distanceTo(s);
			const drift = (span * 0.022 * (t - 1.2)) / d;
			look.x += (pos.z - s.z) * drift;
			look.z -= (pos.x - s.x) * drift;
			look.y = s.y - drop;
			return { pos, look, fov: angleOf(span * (1 - Math.min(t, 4) * 0.012), d), stiff, focus: s, blur: 6 };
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
	 * End-on replay on an extreme long lens beside the main camera: rides the ball from hand to bat, then tilts up to
	 * the batter's face. `since` counts seconds of recorded time from when the ball is dead or away.
	 */
	endOn(pos: [number, number, number], ball: At, face: At, since: () => number): Shot {
		const held = ball().clone();
		return () => {
			const t = since();
			if (t <= 0) held.copy(ball());
			const k = smoothstep(0.1, 0.42, t);
			const look = held.clone().lerp(face().setY(face().y - 0.2), k);
			return { pos: v(...pos), look, fov: lerp(0.9, 1.3, k), stiff: 16, focus: look };
		};
	},
	/** Along the rows of the crowd, from across the rope. `deg` is the way round the ground. */
	crowd(deg: number, turn: 1 | -1): Shot {
		const at = (a: number, r: number, y: number) =>
			v(Math.cos(a * DEG) * (ROPE_X + r), y, Math.sin(a * DEG) * (ROPE_Z + r));
		const pos = at(deg, -36, 2.4);
		return (t) => ({ pos, look: at(deg + turn * (t - 1) * 0.55, 14, 4), fov: 4.8, stiff: 1e5 });
	},
	/** Low hand-held tracking shot alongside a moving subject. */
	track(subject: At, offset: [number, number, number], fov = 30, dof = true): Shot {
		return () => {
			const s = subject().clone();
			return {
				pos: s
					.clone()
					.add(v(...offset))
					.setY(offset[1]),
				look: s.clone().setY(1.05),
				fov,
				stiff: 9,
				focus: dof ? s : undefined,
				handheld: 1,
			};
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
