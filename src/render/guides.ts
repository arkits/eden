import * as THREE from "three";
import type { Vec3 } from "../core/math.ts";
import { lengthShare } from "../sim/analytics.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";
import { canvas, canvasTexture } from "./textures.ts";

const flat = (map: THREE.Texture, w: number, h: number, color = 0xffffff) => {
	const m = new THREE.Mesh(
		new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2),
		new THREE.MeshBasicMaterial({
			map,
			color,
			transparent: true,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -6,
			toneMapped: false,
		}),
	);
	m.renderOrder = 5;
	m.visible = false;
	return m;
};

/** Metres between the marks on the grass under a six. */
const MARKS = 20;

/** On-pitch graphics: landing marker, shot direction, ball-tracking for reviews, and the flight of a six. */
export class Guides {
	readonly group = new THREE.Group();
	private readonly marker: THREE.Mesh;
	private readonly cue: THREE.Mesh;
	private readonly line: THREE.Mesh;
	private readonly fan: THREE.Mesh;
	private readonly feet: THREE.Mesh;
	private readonly track = new THREE.Group();
	private readonly six = new THREE.Group();
	private sixPath: Vec3[] = [];
	private clock = 0;
	private cueSize = 1;

	constructor() {
		const [c, g] = canvas(256, 256);
		g.strokeStyle = "#fff";
		g.lineWidth = 18;
		g.beginPath();
		g.arc(128, 128, 96, 0, Math.PI * 2);
		g.stroke();
		g.lineWidth = 10;
		for (let i = 0; i < 4; i++) {
			const a = (i * Math.PI) / 2;
			g.beginPath();
			g.moveTo(128 + Math.cos(a) * 70, 128 + Math.sin(a) * 70);
			g.lineTo(128 + Math.cos(a) * 36, 128 + Math.sin(a) * 36);
			g.stroke();
		}
		g.fillStyle = "#fff";
		g.beginPath();
		g.arc(128, 128, 13, 0, Math.PI * 2);
		g.fill();
		this.marker = flat(canvasTexture(c), 0.62, 0.8);

		// Bolder than the marker: a filled spot with a dark rim, so its colour reads on a pale pitch.
		const [q, qg] = canvas(256, 256);
		qg.beginPath();
		qg.arc(128, 128, 100, 0, Math.PI * 2);
		qg.fillStyle = "rgba(255,255,255,0.5)";
		qg.fill();
		qg.strokeStyle = "rgba(0,0,0,0.6)";
		qg.lineWidth = 44;
		qg.stroke();
		qg.strokeStyle = "#fff";
		qg.lineWidth = 30;
		qg.stroke();
		this.cue = flat(canvasTexture(q), 0.74, 0.96);

		const [l, lg] = canvas(32, 256);
		lg.fillStyle = "#fff";
		for (let i = 0; i < 8; i++) lg.fillRect(6, i * 32 + 6, 20, 18);
		this.line = flat(canvasTexture(l), 1, 1);

		const [f, fg] = canvas(512, 512);
		// An arrow on an arc, pointing up the texture.
		fg.translate(256, 256);
		fg.strokeStyle = "rgba(255,255,255,0.35)";
		fg.lineWidth = 7;
		fg.beginPath();
		fg.arc(0, 0, 176, 0, Math.PI * 2);
		fg.stroke();
		fg.strokeStyle = "#fff";
		fg.lineWidth = 24;
		fg.beginPath();
		fg.arc(0, 0, 176, -Math.PI / 2 - 0.34, -Math.PI / 2 + 0.34);
		fg.stroke();
		fg.fillStyle = "#fff";
		fg.beginPath();
		fg.moveTo(0, -250);
		fg.lineTo(40, -196);
		fg.lineTo(-40, -196);
		fg.fill();
		this.fan = flat(canvasTexture(f), 4.6, 4.6);
		// Chevrons, pointing up the texture.
		const [w, wg] = canvas(128, 256);
		wg.lineWidth = 22;
		wg.lineJoin = "round";
		for (const [color, by] of [
			["rgba(0,0,0,0.5)", 6],
			["#fff", 0],
		] as const)
			for (let i = 0; i < 3; i++) {
				wg.strokeStyle = color;
				wg.beginPath();
				wg.moveTo(20, 84 + i * 76 + by);
				wg.lineTo(64, 40 + i * 76 + by);
				wg.lineTo(108, 84 + i * 76 + by);
				wg.stroke();
			}
		this.feet = flat(canvasTexture(w), 0.95, 2);
		// The arc and the review are drawn with materials of their own, thrown away after each. A shader goes with the last
		// material that uses it, so without this one, never seen, every six had to have its shader built again.
		const spare = new THREE.Mesh(
			new THREE.PlaneGeometry(0.01, 0.01),
			new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }),
		);
		spare.visible = false;
		this.group.add(this.marker, this.cue, this.line, this.fan, this.feet, this.track, this.six, spare);
	}

	showMarker(p: { x: number; z: number } | undefined, color = 0xffb42e) {
		this.marker.visible = p !== undefined;
		if (!p) return;
		this.marker.position.set(p.x, 0.02, p.z);
		(this.marker.material as THREE.MeshBasicMaterial).color.set(color);
	}
	/** The landing marker that says when to play. */
	showCue(p: { x: number; z: number } | undefined, color = 0xffffff, size = 1) {
		this.cue.visible = p !== undefined;
		if (!p) return;
		this.cue.position.set(p.x, 0.02, p.z);
		(this.cue.material as THREE.MeshBasicMaterial).color.set(color);
		this.cueSize = size;
	}
	/** Expected path after the bounce. */
	showLine(a?: { x: number; z: number }, b?: { x: number; z: number }) {
		this.line.visible = a !== undefined && b !== undefined;
		if (!a || !b) return;
		const len = Math.hypot(b.x - a.x, b.z - a.z);
		this.line.position.set((a.x + b.x) / 2, 0.019, (a.z + b.z) / 2);
		this.line.scale.set(0.07, 1, len);
		this.line.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
		(this.line.material as THREE.MeshBasicMaterial).opacity = 0.6;
	}
	/** Direction is a world heading: 0 is +Z. */
	showAim(at: { x: number; z: number } | undefined, heading = 0, strong = true) {
		this.fan.visible = at !== undefined;
		if (!at) return;
		this.fan.position.set(at.x, 0.022, at.z);
		this.fan.rotation.y = heading + Math.PI;
		const m = this.fan.material as THREE.MeshBasicMaterial;
		m.opacity = strong ? 0.95 : 0.3;
		m.color.set(strong ? 0xffb42e : 0xffffff);
	}

	/** Beside the batter, the way they are about to move: +1 back towards the stumps, -1 down the pitch. */
	showFeet(at: { x: number; z: number } | undefined, way: 1 | -1 = 1) {
		this.feet.visible = at !== undefined;
		if (!at) return;
		this.feet.position.set(at.x, 0.021, at.z);
		this.feet.rotation.y = way > 0 ? Math.PI : 0;
		(this.feet.material as THREE.MeshBasicMaterial).color.set(way > 0 ? 0x7fd4ff : 0xffb42e);
	}

	/** Ball-tracking tube: solid up to impact, then the predicted path. */
	showTrack(path: Vec3[], impact: number, out: boolean) {
		this.clearTrack();
		const tube = (pts: Vec3[], color: number, opacity: number) => {
			if (pts.length < 4) return;
			const step = Math.max(1, Math.floor(pts.length / 70));
			const c = new THREE.CatmullRomCurve3(
				pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map((p) => new THREE.Vector3(p.x, p.y, p.z)),
			);
			const m = new THREE.Mesh(
				new THREE.TubeGeometry(c, 90, 0.036, 10),
				new THREE.MeshBasicMaterial({ color, transparent: true, opacity, toneMapped: false }),
			);
			m.renderOrder = 6;
			this.track.add(m);
		};
		tube(path.slice(0, impact), 0xff3b30, 0.92);
		tube(path.slice(impact), out ? 0xff3b30 : 0x3aa0ff, 0.55);
		// Line of the stumps.
		const lane = new THREE.Mesh(
			new THREE.PlaneGeometry(0.2286, 20.12).rotateX(-Math.PI / 2),
			new THREE.MeshBasicMaterial({
				color: 0x3aa0ff,
				transparent: true,
				opacity: 0.34,
				depthWrite: false,
				toneMapped: false,
			}),
		);
		lane.position.y = 0.021;
		lane.renderOrder = 5;
		this.track.add(lane);
	}
	/** Reveal the tube from bowler to stumps. */
	revealTrack(k: number) {
		const tubes = this.track.children.slice(0, -1) as THREE.Mesh[];
		tubes.forEach((m, i) => {
			const n = m.geometry.index?.count ?? 0;
			const part = Math.min(1, Math.max(0, k * tubes.length - i));
			m.geometry.setDrawRange(0, Math.floor((n * part) / 60) * 60);
		});
	}
	clearTrack() {
		this.empty(this.track);
	}
	private empty(g: THREE.Group) {
		for (const o of g.children) {
			(o as THREE.Mesh).geometry.dispose();
			((o as THREE.Mesh).material as THREE.Material).dispose();
		}
		g.clear();
	}

	/**
	 * The flight of a six, glowing, over a line on the grass with a mark every twenty metres. `path` is evenly spaced in
	 * time, from the bat to the ground. Nothing shows until `revealSixArc`.
	 */
	showSixArc(path: Vec3[], carryMetres: number) {
		this.clearSixArc();
		if (path.length < 4) return;
		this.sixPath = path;
		const add = (geometry: THREE.BufferGeometry, color: number, opacity: number, glow = false) => {
			const m = new THREE.Mesh(
				geometry,
				new THREE.MeshBasicMaterial({
					color,
					transparent: true,
					opacity,
					depthWrite: false,
					toneMapped: false,
					blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
				}),
			);
			m.renderOrder = glow ? 6 : 7;
			this.six.add(m);
		};
		const step = Math.max(1, Math.floor(path.length / 60));
		const curve = new THREE.CatmullRomCurve3(
			path.filter((_, i) => i % step === 0 || i === path.length - 1).map((p) => new THREE.Vector3(p.x, p.y, p.z)),
		);
		add(new THREE.TubeGeometry(curve, 160, 0.13, 8), 0xffd98a, 1);
		// Fainter further out, so that it glows without the bloom that low graphics go without.
		for (const [radius, opacity] of [
			[0.26, 0.4],
			[0.45, 0.2],
			[0.75, 0.1],
		] as const)
			add(new THREE.TubeGeometry(curve, 160, radius, 10), 0xff9d1e, opacity, true);
		// Out from the striker's stumps, where the distance is measured from.
		const end = path.at(-1) as Vec3;
		const heading = Math.atan2(end.x, end.z - STUMPS_Z);
		const flat = (width: number, length: number, along: number) =>
			new THREE.PlaneGeometry(width, length)
				.rotateX(-Math.PI / 2)
				.translate(0, 0.03, along)
				.rotateY(heading)
				.translate(0, 0, STUMPS_Z);
		add(flat(0.16, carryMetres, carryMetres / 2), 0xffffff, 0.35);
		for (let d = MARKS; d < carryMetres; d += MARKS) add(flat(2.4, 0.3, d), 0xffffff, 0.6);
		this.revealSixArc(0);
	}
	/** Draw the arc as far as the ball has got, `k` being how much of its time in the air has gone. */
	revealSixArc(k: number) {
		const share = lengthShare(this.sixPath, k);
		for (const m of this.six.children as THREE.Mesh[]) {
			if (!(m.geometry instanceof THREE.TubeGeometry)) continue;
			const { radialSegments, tubularSegments } = m.geometry.parameters;
			m.geometry.setDrawRange(0, Math.round(share * tubularSegments) * radialSegments * 6);
		}
	}
	clearSixArc() {
		this.empty(this.six);
		this.sixPath = [];
	}
	hideAll() {
		this.showMarker(undefined);
		this.showCue(undefined);
		this.showLine();
		this.showAim(undefined);
		this.showFeet(undefined);
		this.clearTrack();
		this.clearSixArc();
	}
	update(dt: number) {
		this.clock += dt;
		const s = 1 + Math.sin(this.clock * 5) * 0.05;
		this.marker.scale.set(s, 1, s);
		this.cue.scale.set(s * this.cueSize, 1, s * this.cueSize);
	}
}
