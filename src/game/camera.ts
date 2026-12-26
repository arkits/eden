import * as THREE from "three";
import { clamp, damp, smoothstep } from "../core/math.ts";
import type { World } from "../render/world.ts";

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

/** A broadcast gallery: cuts between shots, and operates each one with a little human lag. */
export class CameraRig {
	private readonly world: World;
	private shot: Shot;
	private t = 0;
	private fresh = true;
	private readonly look = v(0, 0, 0);
	private fov = 20;
	private shakeLevel = 0;
	private clock = 0;
	/** Leave out camera shake. */
	steady = false;
	/** Replays come from cameras on tripods. A wobble at full speed would look wrong over slow motion. */
	tripod = false;

	constructor(world: World) {
		this.world = world;
		this.shot = () => ({ pos: v(-43, 36, 63), look: v(0, 5, -9), fov: 50 });
	}

	cut(shot: Shot) {
		this.shot = shot;
		this.t = 0;
		this.fresh = true;
	}
	/** Change the framing without a cut, so the operator pans across. */
	blend(shot: Shot) {
		this.shot = shot;
		this.t = 0;
	}
	shake(level: number) {
		if (this.steady) return;
		this.shakeLevel = Math.max(this.shakeLevel, level);
	}

	update(dt: number) {
		this.t += dt;
		this.clock += dt;
		const cam = this.world.camera;
		const w = this.shot(this.t, dt);
		const k = this.fresh ? 1e6 : (w.stiff ?? 7);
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
		this.world.setDof(w.focus, 3.4);
	}
}

type At = () => THREE.Vector3;

export const shots = {
	/** The classic gantry shot from behind the bowler's arm, tightening as the ball is bowled. */
	end(pos: [number, number, number], bowler: At, tight: () => number): Shot {
		return () => {
			const k = smoothstep(0, 1, tight());
			const b = bowler();
			return {
				pos: v(...pos),
				look: v(0, 0.75, THREE.MathUtils.lerp(Math.min(-3, (b.z + 12) * 0.5), -0.6, k)),
				fov: THREE.MathUtils.lerp(10.6, 6, k),
				stiff: 5,
			};
		};
	},
	/** Over the batter's shoulder. */
	batter(side: number): Shot {
		return () => ({ pos: v(1.0 * side, 2.55, 17.2), look: v(0.1 * side, 0.55, -4), fov: 30, stiff: 6 });
	},
	/** Follow the ball from a fixed position in the stands. */
	follow(pos: [number, number, number], ball: At, subject?: () => THREE.Vector3 | undefined, wide = 13.5): Shot {
		const p = v(...pos);
		let zoom = 0;
		return (t, dt) => {
			const b = ball();
			const s = subject?.();
			zoom = damp(zoom, s ? 1 : 0, 2.2, dt);
			const look = s ? b.clone().lerp(s.clone().setY(0.8), 0.45) : b.clone();
			look.y = Math.max(0.6, look.y * 0.86);
			const d = p.distanceTo(look);
			// Frame about 13 m around the ball unless told otherwise, tightening on the fielder.
			const span = THREE.MathUtils.lerp(wide + clamp(b.y * 0.55, 0, 14), 7.6, zoom) * smoothstep(-0.7, 0.4, t);
			return { pos: p, look, fov: clamp((2 * Math.atan(span / 2 / d) * 180) / Math.PI, 5, 46), stiff: 7.5 };
		};
	},
	/** Slow, hand-held push on a face or figure with the background thrown out of focus. */
	close(
		subject: At,
		facing: () => number,
		o: { dist?: number; angle?: number; height?: number; fov?: number; drop?: number } = {},
	): Shot {
		const { dist = 3.4, angle = 0.35, height = 0, fov = 22, drop = 0.18 } = o;
		let h = Number.NaN;
		return (t, dt) => {
			const s = subject();
			const f = facing();
			h = Number.isNaN(h) ? f : h + Math.atan2(Math.sin(f - h), Math.cos(f - h)) * (1 - Math.exp(-1.6 * dt));
			const a = h + angle + t * 0.035;
			const d = dist * (1 - Math.min(t, 5) * 0.022);
			const look = s.clone();
			look.y -= drop;
			return {
				pos: v(s.x + Math.sin(a) * d, Math.max(0.35, s.y + height), s.z + Math.cos(a) * d),
				look,
				fov,
				stiff: 6,
				focus: s,
				handheld: 0.8,
			};
		};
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
	/** The same shot from an operator holding the camera. */
	handheld(shot: Shot, amount = 1): Shot {
		return (t, dt) => ({ ...shot(t, dt), handheld: amount });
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
