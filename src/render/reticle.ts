import * as THREE from "three";
import { clamp, damp, lerp, smoothstep } from "../core/math.ts";

/** Metres to the outside of the ring: standing still, at its widest as the ball is let go, and closed on the landing spot. */
const REST = 0.42;
const WIDE = 0.68;
const TIGHT = 0.29;
/** Longer down the pitch than across it, since it is mostly seen from low down. */
const STRETCH = 1.3;
/** Turns a second, at rest and at its widest. */
const SPIN = { rest: 0.3, wide: 1.15 };
/** Seconds to fade out. */
const FADE = 0.16;
/** Of a ring of radius 1. */
const HEIGHT = 0.16;
const BAND = 0.3;
const ARC = 2.35;

/** One of the two arms: a solid arc that thins towards its tail, lying flat and centred on the origin. */
function arm(turn: number) {
	const N = 28;
	const outer: THREE.Vector2[] = [];
	const inner: THREE.Vector2[] = [];
	for (let i = 0; i <= N; i++) {
		const k = i / N;
		const a = turn + k * ARC;
		const half = (BAND / 2) * lerp(0.4, 1, smoothstep(0, 0.6, k));
		const at = (r: number) => new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
		outer.push(at(1 - BAND / 2 + half));
		inner.push(at(1 - BAND / 2 - half));
	}
	const bevel = 0.035;
	return new THREE.ExtrudeGeometry(new THREE.Shape([...outer, ...inner.reverse()]), {
		depth: HEIGHT - bevel * 2,
		bevelThickness: bevel,
		bevelSize: bevel,
		bevelOffset: -bevel,
		bevelSegments: 3,
	})
		.translate(0, 0, bevel)
		.rotateX(-Math.PI / 2);
}

/** Light from above baked into the vertices, so that the colour means the same by day and under lights. */
function shade(g: THREE.BufferGeometry) {
	const n = g.getAttribute("normal");
	const colors = new Float32Array(n.count * 3);
	for (let i = 0; i < n.count; i++) colors.fill(lerp(0.34, 1, clamp(n.getY(i), 0, 1) ** 0.8), i * 3, i * 3 + 3);
	return g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

/** Something flat on the ground, as solid at each distance from the middle as `alpha` says. */
function floor(alpha: (r: number) => number, light: number) {
	const g = new THREE.RingGeometry(0.02, 1.4, 48, 16).rotateX(-Math.PI / 2);
	const p = g.getAttribute("position");
	const colors = new Float32Array(p.count * 4);
	for (let i = 0; i < p.count; i++) {
		colors.fill(light, i * 4, i * 4 + 3);
		colors[i * 4 + 3] = alpha(Math.hypot(p.getX(i), p.getZ(i)));
	}
	return g.setAttribute("color", new THREE.BufferAttribute(colors, 4));
}

/**
 * Where the ball will land: two solid arms turning about the spot. They open wide as the ball is let go and close on the
 * spot as it gets there.
 */
export class Reticle {
	readonly group = new THREE.Group();
	private readonly ring = new THREE.Group();
	private readonly solid = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false });
	private readonly ground = new THREE.MeshBasicMaterial({
		vertexColors: true,
		transparent: true,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -6,
		toneMapped: false,
	});
	private on = false;
	private size = 1;
	private drawnSize = 1;
	/** Share of the ball's way to the spot, or undefined when there is no ball on its way. */
	private near?: number;
	private alpha = 0;
	private clock = 0;

	constructor() {
		for (const turn of [0, Math.PI]) this.ring.add(new THREE.Mesh(shade(arm(turn)), this.solid));
		const dome = new THREE.SphereGeometry(0.12, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.7, 1);
		// A wash of the ring's own colour, inside the shadow that lifts the arms off a pale pitch.
		const wash = new THREE.Mesh(
			floor((r) => 0.42 * (1 - smoothstep(0.75, 1, r)), 1),
			this.ground,
		);
		const shadow = new THREE.Mesh(
			floor((r) => 0.5 * (1 - smoothstep(0.1, 1, Math.abs(r - 0.9) / 0.45)), 0),
			this.ground,
		);
		shadow.position.y = 0.004;
		this.group.add(wash, shadow, this.ring, new THREE.Mesh(shade(dome), this.solid));
		this.group.traverse((o) => {
			o.renderOrder = o === wash ? 4 : o === shadow ? 5 : 6;
		});
		this.group.visible = false;
	}

	/** `near` runs from 0 as the ball is let go to 1 as it lands. Leave it out for a spot that is only being aimed at. */
	show(p: { x: number; z: number }, color: number, size = 1, near?: number) {
		if (!this.on) {
			this.alpha = 0;
			this.drawnSize = size * 0.4;
		}
		this.on = true;
		this.group.visible = true;
		this.group.position.set(p.x, 0.02, p.z);
		this.solid.color.set(color);
		this.ground.color.set(color);
		this.size = size;
		this.near = near;
	}
	/** Fade out, or go at once. */
	hide(now = false) {
		this.on = false;
		if (!now) return;
		this.alpha = 0;
		this.group.visible = false;
	}

	/** Metres to the outside of the ring. */
	get radius() {
		return this.group.scale.x;
	}

	update(dt: number) {
		if (!this.group.visible) return;
		this.clock += dt;
		this.alpha = clamp(this.alpha + (this.on ? dt / 0.08 : -dt / FADE), 0, 1);
		if (!this.alpha && !this.on) {
			this.group.visible = false;
			return;
		}
		this.drawnSize = damp(this.drawnSize, this.size, 24, dt);
		const { near, ring } = this;
		/** How far open: 1 at the widest. */
		const open = near === undefined ? 0 : 1 - smoothstep(0.08, 1, near);
		const pulse = near === undefined || near >= 1 ? 1 + Math.sin(this.clock * 6) * 0.035 : 1;
		const r = (near === undefined ? REST : lerp(TIGHT, WIDE, open)) * this.drawnSize * pulse;
		this.group.scale.set(r, r, r * STRETCH);
		// Turned about the spot first and tipped after, so that it rolls like a coin coming to rest.
		const tip = near === undefined ? 0.03 : 0.1 * open;
		const roll = this.clock * 4.2;
		ring.rotation.set(Math.cos(roll) * tip, 0, Math.sin(roll) * tip);
		ring.position.y = Math.sin(tip) + 0.02;
		for (const arm of ring.children) arm.rotation.y -= dt * Math.PI * 2 * lerp(SPIN.rest, SPIN.wide, open);
		this.solid.opacity = this.ground.opacity = this.alpha;
	}
}
