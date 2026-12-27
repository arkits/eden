import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Rng } from "../core/math.ts";
import { type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import { crowdSides, type VenueId } from "../data/venues.ts";
import type { Loader } from "./assets.ts";
import { type People, SKIN } from "./people.ts";
import type { Quality } from "./quality.ts";
import { canvas, canvasTexture } from "./textures.ts";

/** Seat top above the floor in every clip, and how far in front of it people stand. See tools/crowd/moves.py. */
const SEAT = 0.43;
const STAND = 0.27;
const DEG = Math.PI / 180;

/** Pieces in sidelines.glb, made by tools/blender/env_props.py. All face +Z. */
type Piece = "Camera" | "Cart" | "Cone" | "Speaker" | "Case" | "Cover" | "Lens" | "Steps";
export interface Item {
	piece: Piece;
	x: number;
	y: number;
	z: number;
	yaw: number;
}
export type Job = "kid" | "guard" | "crew" | "operator" | "photographer" | "substitute";
export interface Person {
	job: Job;
	clip: string;
	/** Where the feet or the seat of the trousers rest. */
	x: number;
	y: number;
	z: number;
	yaw: number;
	/** Under a dugout roof. */
	covered?: boolean;
	team?: 0 | 1;
}
export interface Dugout {
	team: TeamId;
	/** Heads on the front bench, and a spot at the rope with a clear view of them. */
	at: THREE.Vector3;
	from: THREE.Vector3;
}

/** The stands have four dugouts, at these bearings from +Z towards +X. One on each side is staffed. */
const DUGOUTS = [
	{ bearing: 78.75, team: 0 },
	{ bearing: 281.25, team: 1 },
] as const;
/** Camera platforms in the stands, 3.47 m up. */
export const PLATFORMS = [22.5, 67.5, 157.5, 202.5, 247.5, 337.5];

/** A point `out` metres beyond the LED boards. Negative is on the grass in front of them. */
const ring = (deg: number, out: number) => ({
	x: (72.025 + out) * Math.sin(deg * DEG),
	z: (76.025 + out) * Math.cos(deg * DEG),
});
const inwards = (x: number, z: number) => Math.atan2(-x, -z);

/**
 * Everyone and everything beyond the rope. Nothing stands behind the bowler's arm, where the sight screens and end
 * cameras are, or near a flame jet (pyro.ts). Only seated ball kids come in front of the boards, 3 m clear of the rope
 * and a sliding fielder.
 */
export function sidelines(venue: VenueId): { items: Item[]; people: Person[] } {
	const rng = new Rng([...venue].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) >>> 0);
	const items: Item[] = [];
	const people: Person[] = [];
	if (venue === "gully") {
		for (const { team } of DUGOUTS) {
			const side = team === 0 ? 1 : -1;
			const yaw = (-side * Math.PI) / 2;
			for (let j = -4; j <= 4; j++)
				people.push({
					job: "substitute",
					clip: rng.pick(["sit_idle", "sit_lean", "sit_talk", "sit_fold", "sit_drink"]),
					team,
					covered: true,
					x: side * 8.72,
					y: 0.76,
					z: j * 0.67,
					yaw,
				});
			for (const z of [-9.7, 10.2]) {
				people.push({ job: "kid", clip: "ground_sit", x: side * 7.7, y: 0.13, z, yaw });
				items.push({ piece: "Cone", x: side * 7.5, y: 0.13, z: z + 1, yaw });
			}
			people.push({ job: "crew", clip: "stand_easy", x: side * 7.9, y: 0.13, z: side * 4, yaw });
			items.push({ piece: "Case", x: side * 8.3, y: 0.13, z: side * 5.2, yaw });
		}
		return { items, people };
	}
	const item = (piece: Piece, deg: number, out: number, turn = 0) => {
		const { x, z } = ring(deg, out);
		items.push({ piece, x, y: 0, z, yaw: inwards(x, z) + turn });
	};
	const person = (job: Job, clip: string, deg: number, out: number, turn = 0) => {
		const { x, z } = ring(deg, out);
		people.push({ job, clip, x, y: 0, z, yaw: inwards(x, z) + turn });
	};
	const near = (deg: number, by = 1.6) => deg + rng.range(-by, by);

	for (const deg of [17, 47, 65, 104, 134, 198, 227, 256, 293, 313]) person("kid", "ground_sit", near(deg), -0.3);

	for (const deg of [37, 102.5, 130, 217, 294, 342]) {
		const at = near(deg);
		const { x, z } = ring(at, 1.75);
		const yaw = inwards(x, z) + rng.range(-0.25, 0.25);
		items.push({ piece: "Camera", x, y: 0, z, yaw });
		const back = 0.82;
		people.push({
			job: "operator",
			clip: "stand_operate",
			x: x - Math.sin(yaw) * back,
			y: 0,
			z: z - Math.cos(yaw) * back,
			yaw,
		});
	}
	for (const deg of PLATFORMS) {
		const r = 80.12;
		const [x, z] = [r * Math.sin(deg * DEG), r * Math.cos(deg * DEG)];
		people.push({ job: "operator", clip: "stand_operate", x, y: 3.47, z, yaw: inwards(x, z) });
	}

	// Photographers sit in a row at a corner of the ground.
	for (const deg of [41.5, 220.5])
		for (let k = 0; k < 3; k++) {
			const at = deg + k * 1.15 + rng.range(-0.2, 0.2);
			const turn = rng.range(-0.3, 0.3);
			item("Lens", at, 0.95, turn);
			person("photographer", "sit_shoot", at, 0.95, turn);
		}

	// Stewards watch the stands, or the cricket when nobody is looking.
	for (const deg of [17, 64, 126, 146, 196, 214, 243, 256, 270, 298, 306, 345])
		person("guard", "stand_easy", near(deg), rng.range(2.4, 3.4), rng.chance(0.5) ? Math.PI : rng.range(-0.5, 0.5));

	for (const deg of [51, 95, 112, 140, 230, 265, 321]) {
		const at = near(deg, 1);
		item("Speaker", at, 1.5);
		item("Case", at + 1.5, 1.7 + rng.next(), rng.range(-0.3, 0.3));
		if (rng.chance(0.6)) item("Case", at + 2.6, 2.3 + rng.next(), rng.range(-0.6, 1.6));
		person("crew", rng.pick(["stand_idle", "stand_easy"]), at - 1.4, 1.5 + rng.next(), rng.range(-0.6, 0.6));
		// Two of them talk.
		if (rng.chance(0.55)) person("crew", "stand_idle", at - 2.3, 1.9 + rng.next(), rng.range(-1.6, -0.8));
	}
	for (const deg of [162.5, 311.5]) item("Cover", deg, 3.6);

	for (const { bearing, team } of DUGOUTS) {
		const [sin, cos] = [Math.sin(bearing * DEG), Math.cos(bearing * DEG)];
		/** `along` the bench, `r` from the middle of the ground. */
		const spot = (along: number, r: number) => ({ x: sin * r + cos * along, z: cos * r - sin * along });
		const yaw = bearing * DEG + Math.PI;
		items.push({ piece: "Steps", ...spot(0, 78.2), y: 0, yaw });
		for (const [row, [r, y]] of [
			[78.12, 0.72],
			[79.19, 1.04],
		].entries() as Iterable<[number, [number, number]]>)
			for (let seat = -5; seat <= 5; seat++) {
				if (!rng.chance(row ? 0.7 : 0.9)) continue;
				const clip = rng.pick(["sit_idle", "sit_lean", "sit_lean", "sit_fold", "sit_talk", "sit_drink"]);
				people.push({ job: "substitute", clip, team, covered: true, ...spot(seat, r), y, yaw });
			}
		for (const along of [-6.9, 6.8, 7.5]) {
			const clip = rng.pick(["stand_idle", "stand_easy"]);
			people.push({ job: "substitute", clip, team, ...spot(along, 77.4), y: 0, yaw: yaw + rng.range(-0.4, 0.4) });
		}
		items.push({ piece: "Cart", ...spot(-8.3, 76.2), y: 0, yaw: yaw + 1.3 });
		for (let k = 0; k < 4; k++) items.push({ piece: "Cone", ...spot(8.1 + k * 0.36, 75.6), y: 0, yaw });
	}
	return { items, people };
}

const HI_VIS = "#d9ee2c";
const BLACKS = ["#15171b", "#1d2026", "#23262b", "#1b2430"];
const DARK_TROUSERS = ["#15171c", "#1d222c", "#2a2d33"];

/** What the crowd's cast wear when they are on duty. `long` sleeves reach the wrist. */
interface Outfit {
	body: string;
	sleeves: string;
	long: boolean;
	trousers: string;
}

function outfit(job: Job, n: number, team: TeamId, rng: Rng): Outfit {
	const trousers = rng.pick(DARK_TROUSERS);
	const black = rng.pick(BLACKS);
	if (job === "kid") return { body: "#c8202c", sleeves: "#c8202c", long: false, trousers: "#15171c" };
	if (job === "guard") return { body: HI_VIS, sleeves: black, long: true, trousers };
	if (job !== "substitute") return { body: black, sleeves: black, long: rng.chance(0.6), trousers };
	const { primary, secondary, print } = TEAMS[team];
	// Australia field in gold, and Chennai in yellow.
	const [shirt, trim] = print ? [secondary, primary] : [primary, secondary];
	const dark = `#${new THREE.Color(primary).lerp(new THREE.Color("#0c0f16"), 0.72).getHexString()}`;
	return (
		[
			{ body: shirt, sleeves: dark, long: true, trousers: dark },
			{ body: HI_VIS, sleeves: shirt, long: false, trousers: dark },
			{ body: shirt, sleeves: shirt, long: true, trousers: dark },
			{ body: shirt, sleeves: trim, long: false, trousers: dark },
			{ body: dark, sleeves: shirt, long: true, trousers: dark },
		] as const
	)[n % 5] as Outfit;
}

/** Which of the crowd's cast does each job. Few faces, as each one is a draw call. */
const CAST: Record<Job, number[]> = {
	kid: [14],
	guard: [1, 7],
	crew: [5, 1, 10, 7],
	operator: [7, 5],
	photographer: [5, 10],
	substitute: [0, 7],
};

/** The crew, substitutes, security and ball kids who give the edge of the ground some life, and their equipment. */
export class Sidelines {
	readonly group = new THREE.Group();
	/** Everything here, for haze and the shadow of the stands. */
	readonly materials: THREE.MeshStandardMaterial[];
	private readonly time = { value: 0 };
	private readonly dugouts: Dugout[];

	constructor(props: THREE.Object3D, people: People, venue: VenueId, sides: Sides, quality: Quality, night: boolean) {
		const plan = sidelines(venue);
		const teams = crowdSides(venue, sides);
		const kit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
		kit.name = "M_Sidelines";
		const cloth = this.cloth(people, !quality.fans);
		this.materials = [kit, cloth];
		this.group.add(new THREE.Mesh(equipment(props, plan.items), kit), blobs(plan, night));

		const rng = new Rng(311);
		const by = new Map<number, number[]>();
		const c = new THREE.Color();
		const seen = new Map<Job, number>();
		for (const p of plan.people) {
			const n = seen.get(p.job) ?? 0;
			seen.set(p.job, n + 1);
			const cast = CAST[p.job];
			const who = cast[n % cast.length] as number;
			const data = by.get(who) ?? [];
			by.set(who, data);
			const standing = p.clip.startsWith("stand");
			const size = p.job === "kid" ? 0.8 : who === 10 ? 0.93 : 0.985 + rng.gauss() * 0.02;
			// The clips put the seat at the origin, with the floor below and the feet of people standing in front.
			const up = standing ? SEAT * size : p.job === "photographer" ? SEAT : 0;
			const back = standing ? STAND * size : 0;
			const clip = people.clips[people.clip.get(p.clip) as number] as People["clips"][number];
			data.push(p.x - Math.sin(p.yaw) * back, p.y + up, p.z - Math.cos(p.yaw) * back, p.yaw);
			data.push(clip.row, clip.frames, clip.seconds / rng.range(0.85, 1.15), rng.next());
			const wear = outfit(p.job, n, teams[p.team ?? 0], rng);
			const dye = (colour: string) => {
				c.set(colour).offsetHSL(0, -0.05, rng.gauss() * 0.008);
				data.push(c.r, c.g, c.b);
			};
			dye(wear.body);
			data.push(size);
			dye(wear.trousers);
			data.push(p.covered ? (night ? 0.58 : 0.85) : 1);
			dye(wear.sleeves);
			data.push(wear.long ? 1 : 0);
		}
		const level = { low: 2, medium: 1, high: 0, ultra: 0 }[quality.name];
		for (const [who, data] of by) {
			const g = people.instanced(people.person(who, level));
			const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(data), 20);
			for (const [i, name] of ["aSeat", "aClip", "aBody", "aLegs", "aSleeve"].entries())
				g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4));
			g.instanceCount = data.length / 20;
			const mesh = new THREE.Mesh(g, cloth);
			// The vertex shader puts people in their places.
			mesh.frustumCulled = false;
			this.group.add(mesh);
		}

		this.dugouts = DUGOUTS.map(({ bearing, team }) => {
			if (venue === "gully") {
				const side = team === 0 ? 1 : -1;
				return {
					team: teams[team],
					at: new THREE.Vector3(side * 8.72, 1.45, 0),
					from: new THREE.Vector3(-side * 2, 1.6, 1.3),
				};
			}
			const out = new THREE.Vector3(Math.sin(bearing * DEG), 0, Math.cos(bearing * DEG));
			return {
				team: teams[team],
				at: out.clone().multiplyScalar(78.4).setY(1.35),
				from: out.clone().multiplyScalar(66).setY(1.7),
			};
		});
	}

	static async load(
		loader: Loader,
		people: People,
		venue: VenueId,
		sides: Sides,
		quality: Quality,
		night: boolean,
	): Promise<Sidelines> {
		const { scene } = await loader.model("/models/props/sidelines.glb", 0.3);
		return new Sidelines(scene, people, venue, sides, quality, night);
	}

	/** Where a side's substitutes sit, for a camera. The ground turns round when the bowling is from the `far` end. */
	dugout(team: TeamId, far: boolean): Dugout {
		const d = this.dugouts.find((d) => d.team === team) ?? (this.dugouts[0] as Dugout);
		const turned = (p: THREE.Vector3) => (far ? new THREE.Vector3(-p.x, p.y, -p.z) : p.clone());
		return { team: d.team, at: turned(d.at), from: turned(d.from) };
	}

	update(dt: number) {
		this.time.value += dt;
	}

	/**
	 * The crowd's people under the same lights as the players, each looping one clip. Where the crowd is only pictures
	 * it lets go of its big textures, so the people here get a `small` copy of their own.
	 */
	private cloth(people: People, small: boolean) {
		const m = new THREE.MeshStandardMaterial({ map: people.map, roughness: 0.86 });
		// Packed pictures are small enough as they are.
		if (small && !people.map.mipmaps?.length) {
			const [c, ctx] = canvas(1024, 1024);
			ctx.drawImage(people.map.image as CanvasImageSource, 0, 0, 1024, 1024);
			m.map = canvasTexture(c);
			m.map.flipY = false;
		} else if (!small) m.normalMap = people.normalMap;
		m.name = "M_SidelinePeople";
		m.onBeforeCompile = (s) => {
			const { uBones, uBoneSize } = people.uniforms();
			Object.assign(s.uniforms, { uBones, uBoneSize, uTime: this.time });
			s.vertexShader = s.vertexShader
				.replace(
					"#include <common>",
					`#include <common>
					${SKIN}
					attribute vec4 aSeat, aClip, aBody, aLegs, aSleeve;
					uniform float uTime;
					varying vec3 vDye, vOver;
					varying float vOpen, vPlain;`,
				)
				.replace(
					"#include <beginnormal_vertex>",
					/* glsl */ `mat4 bones = skin(aClip.x + fract(uTime / aClip.z + aClip.w) * aClip.y);
					float facingS = sin(aSeat.w), facingC = cos(aSeat.w);
					mat3 turn = mat3(facingC, 0.0, -facingS, 0.0, 1.0, 0.0, facingS, 0.0, facingC);
					vec3 objectNormal = turn * (mat3(bones) * normal);
					#ifdef USE_TANGENT
					vec3 objectTangent = turn * (mat3(bones) * tangent.xyz);
					#endif
					// The first bone tells what a vertex belongs to. See the list in moves.json.
					float bone = aBone.x;
					bool bare = aMask.r + aMask.g < 0.1;
					bool leg = bone < 0.5 || abs(bone - 10.5) < 1.0 || abs(bone - 17.5) < 1.0;
					bool arm = abs(bone - 7.5) < 1.0 || abs(bone - 14.5) < 1.0;
					// Caps match the sleeves, as a bib or a vest only covers the body.
					vec3 top = arm || abs(bone - 5.0) < 0.5 ? aSleeve.rgb : aBody.rgb;
					vDye = mix(vec3(1.0), top, aMask.r) * mix(vec3(1.0), aLegs.rgb, aMask.g);
					vPlain = bare && (leg || (arm && aSleeve.w > 0.5)) ? 1.0 : 0.0;
					vOver = (leg ? aLegs.rgb : aSleeve.rgb) * vPlain;
					vDye *= 1.0 - vPlain;
					vOpen = mix(0.3, 1.0, aMask.b) * aLegs.w;`,
				)
				.replace(
					"#include <begin_vertex>",
					"vec3 transformed = aSeat.xyz + turn * ((bones * vec4(position, 1.0)).xyz * aBody.w);",
				);
			s.fragmentShader = s.fragmentShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vDye, vOver;\nvarying float vOpen, vPlain;")
				.replace(
					"#include <map_fragment>",
					`#include <map_fragment>
						// Jeans and bare arms are painted on: leave only a little of their light and shade under new cloth.
						// It ends in a clean edge halfway to the next vertex, as a blend would smear the cuffs over the hands.
						if (vPlain > 0.5) diffuseColor.rgb = (0.7 + dot(diffuseColor.rgb, vec3(0.33))) * vOver / vPlain;
						else diffuseColor.rgb *= vDye / (1.0 - vPlain);
						diffuseColor.rgb *= vOpen;`,
				);
		};
		return m;
	}
}

const [m4, q, up, one] = [
	new THREE.Matrix4(),
	new THREE.Quaternion(),
	new THREE.Vector3(0, 1, 0),
	new THREE.Vector3(1, 1, 1),
];

/** Nothing here moves, so every piece goes into one mesh. */
function equipment(props: THREE.Object3D, items: Item[]) {
	const pieces = new Map<string, THREE.BufferGeometry>();
	props.updateMatrixWorld(true);
	props.traverse((o) => {
		const mesh = o as THREE.Mesh;
		if (!mesh.isMesh) return;
		// Undo the packing, so that copies can be moved and joined.
		const g = new THREE.BufferGeometry();
		g.setIndex(mesh.geometry.index);
		for (const [name, size] of [
			["position", 3],
			["normal", 3],
			["color", 3],
		] as const) {
			const from = mesh.geometry.getAttribute(name);
			const to = new THREE.BufferAttribute(new Float32Array(from.count * size), size);
			for (let i = 0; i < from.count; i++) to.setXYZ(i, from.getX(i), from.getY(i), from.getZ(i));
			g.setAttribute(name, to);
		}
		pieces.set(mesh.name, g.applyMatrix4(mesh.matrixWorld));
	});
	return mergeGeometries(
		items.map(({ piece, x, y, z, yaw }) => {
			const g = pieces.get(piece);
			if (!g) throw new Error(`sidelines.glb has no ${piece}`);
			m4.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw), one);
			return g.clone().applyMatrix4(m4);
		}),
	);
}

/** Size of the soft shade each piece leaves on the ground, across and along. */
const FOOTPRINT: Partial<Record<Piece, [number, number]>> = {
	Camera: [1.9, 1.9],
	Cart: [1.3, 1.9],
	Speaker: [1.7, 1.6],
	Case: [2, 1.4],
	Cover: [10, 2.4],
};

/** Soft shade under feet and equipment, which would seem to float without it. */
function blobs({ items, people }: ReturnType<typeof sidelines>, night: boolean) {
	const at: THREE.Matrix4[] = [];
	const put = (x: number, z: number, yaw: number, wide: number, long: number) =>
		at.push(
			new THREE.Matrix4().compose(
				new THREE.Vector3(x, 0.012, z),
				q.setFromAxisAngle(up, yaw),
				new THREE.Vector3(wide, 1, long),
			),
		);
	for (const { piece, x, z, yaw } of items) {
		const size = FOOTPRINT[piece];
		if (size) put(x, z, yaw, ...size);
	}
	for (const { x, y, z, yaw, clip } of people) {
		if (y) continue;
		const ahead = clip === "ground_sit" ? 0.25 : 0;
		put(x + Math.sin(yaw) * ahead, z + Math.cos(yaw) * ahead, yaw, 1, ahead ? 1.3 : 0.9);
	}
	const [c, g] = canvas(64, 64);
	const shade = g.createRadialGradient(32, 32, 2, 32, 32, 31);
	shade.addColorStop(0, "rgba(0,0,0,0.75)");
	shade.addColorStop(0.5, "rgba(0,0,0,0.36)");
	shade.addColorStop(1, "rgba(0,0,0,0)");
	g.fillStyle = shade;
	g.fillRect(0, 0, 64, 64);
	const mesh = new THREE.InstancedMesh(
		new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
		new THREE.MeshBasicMaterial({
			map: canvasTexture(c),
			transparent: true,
			opacity: night ? 0.7 : 0.9,
			depthWrite: false,
		}),
		at.length,
	);
	for (const [i, m] of at.entries()) mesh.setMatrixAt(i, m);
	mesh.frustumCulled = false;
	return mesh;
}
