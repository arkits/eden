import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clamp, damp, smoothstep, type Vec3, wrapAngle } from "../core/math.ts";
import packs from "../data/head-packs.json";
import { type Player, type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import type { Limb } from "../physics/arena.ts";
import type { Loader } from "./assets.ts";
import { BatBlur } from "./batblur.ts";
import { Berth } from "./berth.ts";
import { BOWLS, BowlingController, type BowlingDeliveryOptions } from "./bowling.ts";
import {
	BUILDS,
	bodySculpt,
	faceSculpt,
	fitShirt,
	fullArms,
	fullFace,
	heavyBuild,
	liftSleeves,
	napeCut,
	sculpt,
} from "./build.ts";
import { discard } from "./discard.ts";
import { longSleeves, necktie, shadePlacket, tieSilk } from "./dress.ts";
import { matchFaces } from "./faces.ts";
import { LifeController, type LifeRole } from "./life.ts";
import {
	Arms,
	type BlendWeights,
	blendMotions,
	CLEAR,
	type ClipInfo,
	contactAt,
	Footing,
	type Footprint,
	type Footsteps,
	Inertia,
	type Laying,
	Legs,
	Motion,
	mirror,
	Pose,
	type Rig,
	resolveBlend,
	rigOf,
	rootAt,
	rotateBy,
	runUnder,
	SINK,
	type Stance,
	strafe,
	twistAbout,
} from "./motion.ts";
import { FLESH, fleshy, Muscles } from "./muscle.ts";
import { NeuralMotion } from "./neural.ts";
import { Padding } from "./padding.ts";
import { applyPersonality, type PlayerPersonality, personalityOf } from "./personality.ts";
import type { Quality } from "./quality.ts";
import { type BatImpactOptions, type DiveImpactOptions, ReactionController } from "./reaction.ts";
import { cloth, eye, type FoldBones, hair, lineBed, SHADOW_ONLY, skin, teamTint } from "./shading.ts";
import { Shape, Solid } from "./solids.ts";
import { Tapping } from "./tapping.ts";
import { canvas, canvasTexture } from "./textures.ts";
import { type Moment, Tuck } from "./tuck.ts";

export { type BlendWeights, type ClipInfo, contactAt, rootAt };
export type Costume = "batter" | "fielder" | "keeper" | "umpire";
type Side = TeamId | "ump";
export const OFFICIALS = { main: "classic", leg: "H" } as const;

/** Everything worn in each role, as mesh names in body.glb and gear.glb. */
const WEAR: Record<Costume, string[]> = {
	batter: ["Helmet", "Pad_L", "Pad_R", "Glove_L", "Glove_R"],
	fielder: ["Cap"],
	keeper: ["Cap", "KeeperGlove_L", "KeeperGlove_R", "KeeperPad_L", "KeeperPad_R"],
	umpire: ["Umpire_Hat"],
};
/** Only the fielding side wears sun gear. A bowler sets the glasses aside with the hat. */
export function equipment(costume: Costume, player?: Player) {
	const field = costume === "fielder" || costume === "keeper";
	const extras = field ? player?.details : undefined;
	const [hat, ...pads] = WEAR[costume];
	const headwear = [extras?.includes("hat") ? "Sun_Hat" : hat];
	if (extras?.includes("shades")) headwear.push("Sunglasses");
	const clothes = ["Shoes", ...pads];
	if (extras?.includes("towel")) clothes.push("Towel");
	return { headwear, clothes };
}
const BODY = ["Arms", "Shirt", "Trousers"];
const DECALS = ["Decal_Name", "Decal_Number", "Decal_ChestNumber"];
const LODS = ["", "_LOD1", "_LOD2"];
/** Shape keys which are settled once per costume and baked into the mesh. */
const FACE = ["blink", "jawOpen", "smile", "effort"] as const;
/** How far each goes, from 0 to 1. */
export type Expression = Record<(typeof FACE)[number], number>;
const clothOf = (side: Side) => (side === "ump" ? "#ffffff" : TEAMS[side].cloth);
/** Average colour of the arm texture, which is dyed to match each face. */
const ARM = new THREE.Color("#a2694b");
/** Shapes which come with their own change of shading. */
const SHADED = Object.fromEntries(
	Object.values(FLESH)
		.flat()
		.map((k) => [k, true]),
);
/** Taken at full stretch, down on the ground, with the ball gathered into both hands. */
const LYING = /^(dive_|catch_prone|catch_slip_|keep_take_[LR])/;
/** Frames of those in which the hands are out for the ball, highest first. */
const reaching = (clip: string) =>
	clip === "rope_dive" ? [18, 30] : clip.startsWith("catch_slip_") ? [6, 14] : [13, 22];
/** Metres a batter covers with one step across the crease. */
const CRAB = 0.3;
const STRIDES = /^(walk|jog|sprint|bowl_run|bat_run|bat_walk|celebrate_run)$/;
/** Fielders are down on the grass or sliding along it in these. In all others they are on their feet. */
const SPRAWLED =
	/^(dive_|rope_dive|slide_|lie_|kneel_|gather_(dive|save|slide)_|catch_(leap|scoop|prone|slip|roll)|keep_take_)/;
/** Seconds into these over which they stop running and go down. Until then they are on their feet at full pace. */
const RUNS_INTO: Record<string, readonly [number, number]> = { slide_stop: [0.14, 0.26] };
/** Seconds they take to bring the legs from the run into the slide. */
const GOING_DOWN = 0.26;
/** Two people carrying or being carried. They would come apart. */
const HOISTED = /^(hug_lift|celebrate_lift)$/;
const both = (foot: [number, number], knee: [number, number]): Stance => ({ feet: [foot, foot], knees: [knee, knee] });
/**
 * Where the legs go when somebody else's are in the same place: astride of whoever is being lifted, who has theirs
 * together, and close together in a ring, which is tighter at the feet than at the shoulders. Two in a hug have
 * their right leg in between the other's, and the left one outside.
 */
const STANCES: Record<string, Stance> = {
	hug_front: {
		feet: [
			[0.2, 0.24],
			[0.1, 0.12],
		],
		knees: [
			[0.22, 0.26],
			[0.1, 0.13],
		],
	},
	hug_lift: both([0.25, 0.25], [0.27, 0.32]),
	celebrate_lift: both([0.06, 0.08], [0.07, 0.1]),
	huddle: both([0.05, 0.1], [0.06, 0.1]),
};
/** Clips that take the ball in the bowling hand alone. */
const ONE_HAND = /^(pickup_run|slide_stop|gather_(run|slide)_.*|catch_leap|rope_parry)$/;
/** On their feet with nothing much to do, so the shoulders and head are free to lead them round. */
const LOOSE = /^(ready|idle|keep_crouch|ump_idle|turn_|run_stop|walk$|jog$|sprint$)/;
/** Umpires and batters use the fielders' footwork in these. Signals and strokes have feet of their own. */
const AMBLES = /^(ump_idle|turn_|run_stop|walk$|jog$|sprint$|bat_(idle|walk|run|bowled)$)/;
/** Waiting for the ball. A batter who is sent across the crease or back into it meanwhile steps as they have to. */
const WAITS = /^bat_(stance|trigger)$/;
/** Seconds a batter takes to put the bat down on the turf as they take guard. */
const TAKE_GUARD = 0.4;
/** Ways of standing about. No two players are ever at the same point of one. */
const LULLS = /^(ready|ready_2|idle|idle_2|idle_3|clap)$/;
/** Radians the eyes and neck cover by themselves before anybody bothers to move their feet. */
const GLANCE = 0.55;
/** Clips in which the body turns as the feet go. */
const TURNS = /^(appeal_turn|bat_turn)$/;
/** Batters take the very steps these were drawn with, as in every stroke, unless something else is moving them. */
const DRAWN = /^bat_(backup|run_in|slide|turn|trigger|dejected.*|enter_.*)$/;
/** How far through its stride a run is when the turn for it comes out on the first step. */
const OFF_THE_TURN = 0.34;
/**
 * The nearest to the body that some strokes are played, along the clip's X. Any nearer and the bat comes down on the front
 * leg, so the batter moves over inside the line instead.
 */
const NEAREST: Record<string, number> = { defend_back: -0.3 };
/** People shake hands with the right and hug right arm over left, whichever hand they bowl with. */
const RIGHT_HANDED = /^(handshake|hug_front)$/;
const UP = new THREE.Vector3(0, 1, 0);
/** A whole player, however they are standing, in their own space. */
const REACH = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.9);

/** Each player has some fifty pieces, for every distance and with or without a hat, and shows about eight at a time. */
class Piece extends THREE.SkinnedMesh {
	override updateMatrixWorld(force?: boolean) {
		// `cull` picks what shows before the frame is drawn, so whatever comes into view is put in place in time.
		if (this.visible) super.updateMatrixWorld(force);
	}
}

interface Part {
	/** Shape key names in order. */
	keys: string[];
	geometry: THREE.BufferGeometry;
	source: THREE.MeshStandardMaterial;
}
interface HeadInfo {
	skin: string;
	hair: string;
}

export class PlayerKit {
	readonly info: Record<string, ClipInfo>;
	readonly motions = new Map<string, Motion>();
	readonly rig: Rig;
	readonly legs: Legs;
	readonly arms: Arms;
	readonly neural?: NeuralMotion;
	private readonly contact = new Map<string, Float32Array>();
	readonly bat: THREE.Object3D;
	readonly ball: THREE.Object3D;
	private readonly bones: THREE.Object3D;
	private readonly inverses: THREE.Matrix4[];
	private readonly parts = new Map<string, Part[]>();
	private readonly baked = new Map<string, Part[]>();
	private readonly assignments: ReadonlyMap<string, Player["head"]>;
	private readonly heads: Record<string, HeadInfo>;
	private readonly shaved: Map<string, THREE.Texture>;
	private readonly tie = new THREE.MeshStandardMaterial({ name: "Tie", map: tieSilk(), roughness: 0.48 });
	private readonly official: THREE.Texture;
	private readonly kits = new Map<Side | "classic", { shirt: THREE.Texture; trousers: THREE.Texture }>();
	private readonly folds: Record<"shirt" | "trousers" | "raise" | "twist" | "bend" | "masks" | "tense", THREE.Texture>;
	private readonly materials = new Map<string, THREE.Material>();
	private readonly foldBones: FoldBones;
	/** The soft shade under everyone. */
	private readonly blob: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
	private readonly shells = new Map<string, Float32Array>();
	/** Whether the picture has several samples a pixel, which soft strands of hair need. */
	private readonly fine: boolean;
	/** Share of the light from all round which reaches a player. By day the stands hide the lower half of the sky. */
	private readonly skylight: number;
	private readonly parents: string[];

	private constructor(p: {
		models: THREE.Object3D[];
		anims: THREE.AnimationClip[];
		info: Record<string, ClipInfo>;
		assignments: ReadonlyMap<string, Player["head"]>;
		heads: Record<string, HeadInfo>;
		shaved: Map<string, THREE.Texture>;
		bat: THREE.Object3D;
		ball: THREE.Object3D;
		textures: THREE.Texture[];
		sides: Sides;
		neural?: ArrayBuffer;
		fine: boolean;
		night: boolean;
	}) {
		this.skylight = p.night ? 0.9 : 0.66;
		this.fine = p.fine;
		this.info = p.info;
		this.assignments = p.assignments;
		this.heads = p.heads;
		this.shaved = p.shaved;
		this.bat = lodProp(p.bat);
		this.ball = lodProp(p.ball);
		let skeleton: THREE.Skeleton | undefined;
		for (const model of p.models) {
			model.updateMatrixWorld(true);
			model.traverse((o) => {
				const mesh = o as THREE.SkinnedMesh;
				if (!mesh.isSkinnedMesh) return;
				skeleton ??= mesh.skeleton;
				const name = partName(mesh);
				if (/^(Keeper)?Pad_/.test(name)) lineBed(mesh.geometry.getAttribute("uv") as THREE.BufferAttribute);
				const list = this.parts.get(name) ?? [];
				list.push({
					keys: Object.keys(mesh.morphTargetDictionary ?? {}),
					geometry: mesh.geometry,
					source: mesh.material as THREE.MeshStandardMaterial,
				});
				this.parts.set(name, list);
			});
		}
		if (!skeleton) throw new Error("No skeleton in the player models");
		this.rig = rigOf(skeleton.bones);
		this.legs = new Legs(this.rig);
		this.arms = new Arms(this.rig);
		this.neural = p.neural ? NeuralMotion.parse(p.neural) : undefined;
		this.parents = skeleton.bones.map((b) => b.parent?.name ?? "");
		this.inverses = skeleton.boneInverses;
		this.bones = skeleton.bones[0] as THREE.Object3D;
		for (const c of p.anims) this.motions.set(c.name, new Motion(c, this.rig));
		const at = (n: string) => this.rig.names.indexOf(n);
		this.foldBones = {
			hips: at("hips"),
			chest: at("chest"),
			armL: at("upperarm_L"),
			armR: at("upperarm_R"),
			thighL: at("thigh_L"),
			thighR: at("thigh_R"),
			shinL: at("shin_L"),
			shinR: at("shin_R"),
		};
		const tex = (i: number) => p.textures[i] as THREE.Texture;
		for (const [i, side] of [...p.sides, "ump" as const].entries()) {
			this.kits.set(side, { shirt: tex(2 * i), trousers: tex(2 * i + 1) });
		}
		this.official = tex(13);
		this.kits.set("classic", { shirt: tex(14), trousers: tex(15) });
		this.folds = {
			shirt: tex(6),
			trousers: tex(7),
			raise: tex(8),
			twist: tex(9),
			bend: tex(10),
			masks: tex(11),
			tense: tex(12),
		};
		const [c, g] = canvas(128, 128);
		const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
		grd.addColorStop(0, "rgba(0,0,0,0.62)");
		grd.addColorStop(0.45, "rgba(0,0,0,0.3)");
		grd.addColorStop(1, "rgba(0,0,0,0)");
		g.fillStyle = grd;
		g.fillRect(0, 0, 128, 128);
		this.blob = new THREE.Mesh(
			new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2),
			new THREE.MeshBasicMaterial({
				map: canvasTexture(c),
				transparent: true,
				depthWrite: false,
				polygonOffset: true,
				polygonOffsetFactor: -4,
			}),
		);
		this.blob.renderOrder = 2;
	}

	static async load(loader: Loader, sides: Sides, quality: Quality, night: boolean) {
		const d = "/models/players/";
		const image = (n: string, srgb = false) => loader.texture(`${d}${n}.webp`, srgb);
		const players = sides.flatMap((id) => TEAMS[id].players);
		const assignments = matchFaces(players);
		const bald = players.filter((p) => p.details.includes("bald")).map((p) => assignments.get(p.id) ?? p.head);
		// Only load textures for this match. The two umpires use D and H.
		const worn = new Set<string>(["D", "H", ...assignments.values()]);
		const inMatch = (name: string) => !name.startsWith("Head_") || worn.has(name.charAt(5));
		const [body, heads, gear, anims, bat, ball, info, faces, neural, shaved, ...textures] = await Promise.all([
			loader.model(`${d}body.glb`, 3),
			Promise.all(Object.keys(packs).map((pack) => loader.model(`${d}${pack}.glb`, 6, inMatch))),
			loader.model(`${d}gear.glb`, 4),
			loader.model(`${d}anims.glb`, 2),
			loader.model(`${d}bat.glb`),
			loader.model(`${d}ball.glb`),
			loader.json<Record<string, ClipInfo>>(`${d}anims.json`),
			loader.json<Record<string, HeadInfo>>(`${d}heads.json`),
			loader.bytes(`${d}neural.bin`, 0.15),
			Promise.all(bald.map(async (id) => [id, await image(`shaved_${id}`, true)] as const)),
			...[...sides, "ump"].flatMap((id) => [image(`kit_${id}_shirt`, true), image(`kit_${id}_trousers`, true)]),
			image("kit_shirt_normal"),
			image("kit_trousers_normal"),
			image("shirt_fold_raise"),
			image("shirt_fold_twist"),
			image("trousers_fold_bend"),
			image("body_masks"),
			image("arms_flex"),
			image("official", true),
			image("kit_classic_shirt", true),
			image("kit_classic_trousers", true),
		]);
		return new PlayerKit({
			models: [body.scene, ...heads.map((h) => h.scene), gear.scene],
			assignments,
			anims: anims.animations,
			info,
			heads: faces,
			shaved: new Map(shaved),
			bat: bat.scene,
			ball: ball.scene,
			sides,
			neural,
			textures,
			fine: quality.msaa > 0,
			night,
		});
	}

	/** Call it once every actor is gone. Whoever loaded the pictures lets go of them. */
	dispose() {
		for (const p of [...this.parts.values(), ...this.baked.values()].flat()) p.geometry.dispose();
		for (const m of this.materials.values()) m.dispose();
		discard(this.bat);
		discard(this.ball);
		this.tie.map?.dispose();
		this.tie.dispose();
		this.blob.geometry.dispose();
		this.blob.material.map?.dispose();
		this.blob.material.dispose();
	}

	/** How firmly a foot is planted at this point of a running cycle, 0-1. */
	grounded(clip: string, phase: number): number {
		let table = this.contact.get(clip);
		if (!table) {
			const m = this.motions.get(clip) as Motion;
			const { duration } = this.info[clip] as ClipInfo;
			const pose = new Pose(this.rig.names.length);
			const low = Array.from({ length: 48 }, (_, i) => {
				m.sample((i / 48) * duration, pose);
				return this.legs.lowest(pose);
			});
			const floor = Math.min(...low);
			table = Float32Array.from(low, (y) => 1 - clamp((y - floor - 0.03) / 0.05, 0, 1));
			this.contact.set(clip, table);
		}
		const f = (((phase % 1) + 1) % 1) * table.length;
		const i = Math.floor(f);
		const a = table[i % table.length] as number;
		return a + ((table[(i + 1) % table.length] as number) - a) * (f - i);
	}

	/** Shared materials by default; pass per-actor `wear` for individual kit dirt & sweat gloss (reuses compiled programs). */
	private material(
		src: THREE.MeshStandardMaterial,
		side: Side,
		head: string,
		wear?: {
			player?: Player;
			dirt: THREE.IUniform<number>;
			sweat: THREE.IUniform<number>;
			own: (THREE.Material | THREE.Texture)[];
		},
	): THREE.Material {
		const n = src.name;
		const isCloth = n === "M_Shirt" || n === "M_Trousers";
		const isSkin = n === "M_Skin" || n.startsWith("M_Skin_");
		const perActor = !!wear && (isCloth || isSkin);
		const scope = /Shirt|Trousers|Headwear|Pads/.test(n) ? side : n === "M_Skin" ? head : "all";
		const classic = head === OFFICIALS.main;
		const key = `${n}:${classic ? "classic" : scope}`;
		if (!perActor) {
			const found = this.materials.get(key);
			if (found) return found;
		}
		const m = src.clone();
		m.envMapIntensity = this.skylight;
		if (isCloth) {
			const shirt = n === "M_Shirt";
			const kit = this.kits.get(classic ? "classic" : side);
			if (!kit) throw new Error(`Kit unavailable for ${side}`);
			m.map = shirt ? kit.shirt : kit.trousers;
			m.normalMap = shirt ? this.folds.shirt : this.folds.trousers;
			if (classic && shirt) {
				m.color.set(0xc4d7e8);
				m.vertexColors = true;
			}
			m.normalScale.setScalar(1);
			cloth(m, shirt ? "shirt" : "trousers", this.foldBones, this.folds, wear?.dirt);
		} else if (n === "M_Headwear" || n === "M_Pads") teamTint(m, new THREE.Color(clothOf(side)), n === "M_Pads");
		else if (isSkin) {
			// Dye from each texture’s own swatch to one complexion in linear light.
			const base = new THREE.Color(this.heads[classic ? "D" : head].skin);
			if (classic && n !== "M_Skin") m.map = this.official;
			const target = classic
				? new THREE.Color("#d49e89")
				: wear?.player
					? new THREE.Color(wear.player.complexion)
					: base;
			const source = n === "M_Skin" ? ARM : base;
			m.color.setRGB(target.r / source.r, target.g / source.g, target.b / source.b);
			if (n !== "M_Skin" && wear?.player?.details.includes("bald")) m.map = this.shaved.get(head) ?? m.map;
			skin(m, n === "M_Skin" ? { map: this.folds.tense, shapes: FLESH.Arms as string[] } : undefined, wear?.sweat);
		} else if (/Hair|Beard|Crop|Lash/.test(n)) hair(m, this.fine ? "soft" : "hard");
		else if (n.startsWith("M_Eyes")) {
			m.envMapIntensity = 1.4;
			eye(m);
		}
		if (perActor && wear) wear.own.push(m);
		else this.materials.set(key, m);
		return m;
	}

	/** One of the two passes that draw hair close up in pictures with one sample a pixel. */
	private strands(src: THREE.MeshStandardMaterial, pass: "solid" | "fringe") {
		const key = `${src.name}:${pass}`;
		const found = this.materials.get(key);
		if (found) return found;
		const m = src.clone();
		m.envMapIntensity = this.skylight;
		hair(m, pass);
		this.materials.set(key, m);
		return m;
	}

	/** Cut away hair which a hat would cover, so no strand pokes through the cloth. */
	private tuck(parts: Part[], hat: string): Part[] {
		const key = `tuck|${hat}`;
		// Radius of the hat in each direction from the middle of the head.
		let shell = this.shells.get(key);
		const centre = v1.set(0, 0, 0);
		for (let i = this.rig.names.indexOf("head"); i >= 0; ) {
			centre.add(this.rig.rest[i] as THREE.Vector3);
			i = this.rig.names.indexOf(this.parents[i] as string);
		}
		centre.y += 0.09;
		const [W, H] = [48, 24];
		const cell = (x: number, y: number, z: number) => {
			const r = Math.hypot(x, y, z);
			const u = Math.floor((Math.atan2(x, z) / (2 * Math.PI) + 0.5) * W) % W;
			return [Math.min(H - 1, Math.floor((Math.asin(y / r) / Math.PI + 0.5) * H)) * W + u, r] as const;
		};
		if (!shell) {
			shell = new Float32Array(W * H);
			for (const p of this.parts.get(hat) ?? []) {
				if (/Grille/.test(p.source.name)) continue;
				const a = p.geometry.getAttribute("position");
				const ix = p.geometry.index as THREE.BufferAttribute;
				// Points across every triangle, so that big ones leave no gaps.
				for (let t = 0; t < ix.count; t += 3)
					for (const [i, j, k] of SPREAD) {
						const at = (f: "getX" | "getY" | "getZ") =>
							a[f](ix.getX(t)) * i + a[f](ix.getX(t + 1)) * j + a[f](ix.getX(t + 2)) * k;
						const [c, r] = cell(at("getX") - centre.x, at("getY") - centre.y, at("getZ") - centre.z);
						if (r < 0.17 && at("getY") > centre.y - 0.02) shell[c] = Math.max(shell[c] as number, r);
					}
			}
			this.shells.set(key, shell);
		}
		const cover = shell;
		return parts.map((p) => {
			if (!/Hair|Crop/.test(p.source.name)) return p;
			const a = p.geometry.getAttribute("position");
			const ix = p.geometry.index as THREE.BufferAttribute;
			const hidden = (i: number) => {
				const [c, r] = cell(a.getX(i) - centre.x, a.getY(i) - centre.y, a.getZ(i) - centre.z);
				return (cover[c] as number) > 0 && r > (cover[c] as number) - 0.012;
			};
			const keep: number[] = [];
			for (let t = 0; t < ix.count; t += 3) {
				const tri = [ix.getX(t), ix.getX(t + 1), ix.getX(t + 2)];
				if (!tri.some(hidden)) keep.push(...tri);
			}
			p.geometry.setIndex(keep);
			return p;
		});
	}

	/** A mesh with some shape keys settled and the unused ones dropped. */
	private part(
		name: string,
		settle: string[] = [],
		live: readonly string[] = [],
		build?: Player["build"] | "classic",
	): Part[] {
		const key = `${name}|${settle}|${live.length}|${build}`;
		const done = this.baked.get(key);
		if (done) return done;
		const out = (this.parts.get(name) ?? []).map(({ geometry, source, keys: names }) => {
			const g = new THREE.BufferGeometry();
			g.setIndex(geometry.index);
			for (const [k, a] of Object.entries(geometry.attributes)) g.setAttribute(k, a);
			g.morphTargetsRelative = true;
			const position = geometry.morphAttributes.position ?? [];
			for (const s of settle) {
				const delta = position[names.indexOf(s)];
				if (!delta) continue;
				const from = g.getAttribute("position");
				const to = new Float32Array(from.count * 3);
				for (let i = 0; i < from.count; i++) {
					to[i * 3] = from.getX(i) + delta.getX(i);
					to[i * 3 + 1] = from.getY(i) + delta.getY(i);
					to[i * 3 + 2] = from.getZ(i) + delta.getZ(i);
				}
				g.setAttribute("position", new THREE.BufferAttribute(to, 3));
			}
			// Farther levels of detail leave out the shapes too small to see.
			const keys = live.filter((l) => names.includes(l));
			for (const kind of ["position", "normal"] as const) {
				const from = geometry.morphAttributes[kind];
				// Expressions move a face without a normal of their own.
				if (!keys.length || !from || (kind === "normal" && !((keys[0] as string) in SHADED))) continue;
				g.morphAttributes[kind] = keys.map((k) => {
					const a = from[names.indexOf(k)] as THREE.BufferAttribute;
					a.name = k;
					return a;
				});
			}
			if (name.startsWith("Shirt") || name.startsWith("Decal_")) {
				liftSleeves(g);
				keys.push("sleeve_L", "sleeve_R");
			}
			if (build === "classic") {
				if (name.startsWith("Arms")) sculpt(g, fullArms);
				else if (name.startsWith("Trousers")) sculpt(g, heavyBuild);
				else if (name.startsWith("Shirt")) fitShirt(g, this.rig.names);
			} else if (build) sculpt(g, bodySculpt(build));
			return { geometry: g, source, keys };
		});
		this.baked.set(key, out);
		return out;
	}

	private head(name: string, hat: string, live: readonly string[], player?: Player, classic = false): Part[] {
		const bald = player?.details.includes("bald");
		const key = `${name}|${hat}|${player?.shape}|${bald}|${classic}|worn`;
		const done = this.baked.get(key);
		if (done) return done;
		const lod = /_LOD\d$/.exec(name)?.[0] ?? "";
		// Hats differ in shape, so each cuts its own copy.
		const fresh = this.part(name, hat ? ["hat"] : [], live)
			.filter((p) => (!bald || !/Hair|Crop/.test(p.source.name)) && (!classic || !/Beard/.test(p.source.name)))
			.map((p) => ({ ...p, geometry: shallow(p.geometry) }));
		const shape = classic ? fullFace : faceSculpt(player?.shape ?? "oval");
		if (shape) for (const p of fresh) if (/Skin|Mouth|Beard/.test(p.source.name)) sculpt(p.geometry, shape);
		if (classic) for (const p of fresh) if (/Hair|Crop/.test(p.source.name)) napeCut(p.geometry);
		const out = hat ? this.tuck(fresh, hat + lod) : fresh;
		this.baked.set(key, out);
		return out;
	}

	/** Pads, gloves and the like share one texture, so they are drawn as one mesh. */
	private outfit(names: string[], lod: string, build?: Player["build"]): Part[] {
		// The towel hangs against the seat, so it takes the same shape as the trousers.
		const shaped = names.includes("Towel") ? build : undefined;
		const key = `${names}|${lod}|${shaped}`;
		const done = this.baked.get(key);
		if (done) return done;
		const by = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>();
		for (const n of names)
			for (const p of this.part(n + lod, [], [], n === "Towel" ? shaped : undefined))
				by.set(p.source, [...(by.get(p.source) ?? []), p.geometry]);
		const out = [...by].map(([source, list]) => ({
			source,
			keys: [],
			geometry: list.length > 1 ? mergeGeometries(list) : (list[0] as THREE.BufferGeometry),
		}));
		this.baked.set(key, out);
		return out;
	}

	/** Name and number on one sheet: the name across the top, the number below. */
	private lettering(player: Player, side: Side) {
		const team = side === "ump" ? undefined : TEAMS[side];
		const [ink, line] = team?.print ?? ["#f6f5ee", team?.primary ?? "#202539"];
		const [c, g] = canvas(512, 512);
		g.textAlign = "center";
		g.textBaseline = "middle";
		const name = player.short.toUpperCase();
		g.fillStyle = ink;
		g.font = `800 ${Math.min(104, 1500 / Math.max(name.length, 5) / 1.35)}px "Barlow Condensed", sans-serif`;
		g.fillText(name, 256, 70);
		g.font = '800 236px "Barlow Condensed", sans-serif';
		g.lineWidth = 12;
		g.strokeStyle = line;
		g.strokeText(String(player.number), 128, 268);
		g.fillText(String(player.number), 128, 268);
		const t = canvasTexture(c);
		t.flipY = false;
		return new THREE.MeshStandardMaterial({
			map: t,
			transparent: true,
			roughness: 0.6,
			polygonOffset: true,
			polygonOffsetFactor: -3,
			depthWrite: false,
		});
	}
	private decals(lod: string, build: Player["build"]): THREE.BufferGeometry {
		const key = `decals|${lod}|${build}`;
		const done = this.baked.get(key)?.[0];
		if (done) return done.geometry;
		const live = FLESH.Shirt as string[];
		const [first] = this.part(DECALS[0] + lod, [], live, build) as [Part];
		const geometry = mergeGeometries(
			DECALS.map((n) => {
				const g = shallow((this.part(n + lod, [], live, build)[0] as Part).geometry);
				const uv = g.getAttribute("uv").clone();
				for (let i = 0; i < uv.count; i++)
					if (n === "Decal_Name") uv.setY(i, uv.getY(i) / 4);
					else uv.setXY(i, uv.getX(i) / 2, 0.25 + uv.getY(i) / 2);
				g.setAttribute("uv", uv);
				return g;
			}),
		);
		for (const list of Object.values(geometry.morphAttributes))
			list.forEach((a, i) => {
				a.name = first.keys[i] as string;
			});
		this.baked.set(key, [{ ...first, geometry }]);
		return geometry;
	}

	/** Everything solid about a player as one plain mesh, for shadows. */
	private silhouette(key: string, parts: Part[]): THREE.BufferGeometry {
		const done = this.baked.get(key)?.[0];
		if (done) return done.geometry;
		const solid = parts.filter((p) => !/Decal|Mouth|Eyes|Water|Lash|Beard|M_Crop_/.test(p.source.name));
		const total = solid.reduce((n, p) => n + p.geometry.getAttribute("position").count, 0);
		const [position, bone, weight] = [
			new Float32Array(total * 3),
			new Uint8Array(total * 4),
			new Float32Array(total * 4),
		];
		const index: number[] = [];
		let at = 0;
		for (const { geometry: g } of solid) {
			const [p, b, w] = ["position", "skinIndex", "skinWeight"].map((n) => g.getAttribute(n)) as [
				THREE.BufferAttribute,
				THREE.BufferAttribute,
				THREE.BufferAttribute,
			];
			for (let i = 0; i < p.count; i++) {
				position.set([p.getX(i), p.getY(i), p.getZ(i)], (at + i) * 3);
				bone.set([b.getX(i), b.getY(i), b.getZ(i), b.getW(i)], (at + i) * 4);
				weight.set([w.getX(i), w.getY(i), w.getZ(i), w.getW(i)], (at + i) * 4);
			}
			const ix = g.index as THREE.BufferAttribute;
			for (let i = 0; i < ix.count; i++) index.push(ix.getX(i) + at);
			at += p.count;
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
		geometry.setAttribute("skinIndex", new THREE.BufferAttribute(bone, 4));
		geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weight, 4));
		geometry.setIndex(index);
		this.baked.set(key, [{ keys: [], geometry, source: SHADOW_ONLY as unknown as THREE.MeshStandardMaterial }]);
		return geometry;
	}

	create(
		costume: Costume,
		side: Side,
		player?: Player,
		face = player ? (this.assignments.get(player.id) ?? player.head) : "H",
	): Actor {
		const root = this.bones.clone(true);
		const bones = this.rig.names.map((n) => (root.name === n ? root : root.getObjectByName(n)) as THREE.Bone);
		const skeleton = new THREE.Skeleton(bones, this.inverses);
		const model = new THREE.Group();
		model.add(root);
		const own: (THREE.Material | THREE.Texture)[] = [];
		// The long-sleeved official at the bowler’s end.
		const heavy = costume === "umpire" && face === OFFICIALS.main;
		const batting = costume === "batter";
		const gloved = batting || costume === "keeper";
		const { headwear, clothes } = equipment(costume, player);
		const details: Detail[] = LODS.map(() => ({ always: [], hat: [], bare: [], face: [] }));
		const shadows: ActorParts["shadows"] = [];

		const add = (list: THREE.SkinnedMesh[], geometry: THREE.BufferGeometry, material: THREE.Material) => {
			const m = new Piece(geometry, material);
			// It goes where the player goes.
			m.matrixAutoUpdate = false;
			m.bind(skeleton, new THREE.Matrix4());
			m.frustumCulled = false;
			// How far off it is decides what is drawn first. Left to measure that itself, three.js moves every point of the
			// shape by its bones, which held the picture up whenever someone new came out.
			m.boundingSphere = REACH;
			m.receiveShadow = true;
			m.visible = false;
			model.add(m);
			list.push(m);
			return m;
		};
		const letters = player && this.lettering(player, side);
		if (letters) own.push(letters, letters.map as THREE.Texture);
		const actorWear = costume === "umpire" ? undefined : { player, dirt: { value: 0 }, sweat: { value: 0 }, own };
		const actorMats = new Map<string, THREE.Material>();
		const matFor = (src: THREE.MeshStandardMaterial) => {
			if (!actorWear) return this.material(src, side, face);
			const key = src.name;
			let mat = actorMats.get(key);
			if (!mat) {
				mat = this.material(src, side, face, actorWear);
				actorMats.set(key, mat);
			}
			return mat;
		};
		LODS.forEach((lod, level) => {
			const d = details[level] as Detail;
			const wearing = (list: THREE.SkinnedMesh[], parts: Part[]) =>
				parts.map((p) => add(list, p.geometry, matFor(p.source)));
			const body = [
				...BODY.flatMap((n) =>
					this.part(
						n + lod,
						gloved ? (n === "Arms" ? ["gloved"] : n === "Trousers" ? ["padded"] : []) : [],
						// Pads hide the calves.
						(FLESH[n] as string[]).filter((k) => !gloved || !k.startsWith("calf")),
						heavy ? "classic" : player?.build,
					),
				),
				...this.outfit(clothes, lod, player?.build),
			];
			if (heavy) {
				const key = `classic${lod}`;
				let finish = this.baked.get(key);
				if (!finish) {
					const shirt = body.find((p) => p.source.name === "M_Shirt");
					if (!shirt) throw new Error("Missing umpire shirt");
					shadePlacket(shirt.geometry);
					const tie = necktie(shirt.geometry, level);
					finish = [
						{ geometry: longSleeves(shirt.geometry, this.rig, this.inverses, level), source: shirt.source, keys: [] },
						{ geometry: tie, source: this.tie, keys: tie.morphAttributes.position?.map((a) => a.name) ?? [] },
					];
					this.baked.set(key, finish);
				}
				body.push(...finish);
			}
			wearing(d.always, body);
			if (letters) add(d.always, this.decals(lod, player.build), letters).renderOrder = 1;
			for (const hat of [true, false]) {
				if (!hat && costume !== "fielder") continue;
				const top = [
					...(hat ? this.outfit(headwear, lod) : []),
					// Tears and lashes are too small to see past arm's length.
					...this.head(
						`Head_${heavy ? "D" : face}${lod}`,
						hat ? (headwear[0] as string) : "",
						level === 0 ? FACE : [],
						player,
						heavy,
					).filter((p) => level === 0 || !/Water|Lash/.test(p.source.name)),
				];
				const list = hat ? d.hat : d.bare;
				const twice = (p: Part) => !this.fine && level < 2 && /Hair|Beard|Crop/.test(p.source.name);
				const worn = wearing(
					list,
					top.filter((p) => !twice(p)),
				);
				for (const p of top.filter(twice))
					for (const pass of ["solid", "fringe"] as const)
						worn.push(add(list, p.geometry, this.strands(p.source, pass)));
				for (const m of worn) if (level === 0 && m.morphTargetInfluences) d.face.push(m);
				if (level === 0) continue;
				const caster = add(
					[],
					this.silhouette(`${clothes}|${player?.id ?? face}|${hat ? headwear : "bare"}|${lod}`, [...body, ...top]),
					SHADOW_ONLY,
				);
				caster.castShadow = true;
				caster.receiveShadow = false;
				caster.frustumCulled = true;
				shadows.push({ mesh: caster, far: level === 2, hat });
			}
		});
		return new Actor(this, model, bones, {
			costume,
			side,
			player,
			heavy,
			details,
			shadows,
			own,
			blob: this.blob.clone(),
			wear: actorWear ? { dirt: actorWear.dirt, sweat: actorWear.sweat } : undefined,
		});
	}
}

const SPREAD = [
	[1, 0, 0],
	[0, 1, 0],
	[0, 0, 1],
	[0.5, 0.5, 0],
	[0, 0.5, 0.5],
	[0.5, 0, 0.5],
	[0.34, 0.33, 0.33],
] as const;
/** Same data, separate triangle list. */
function shallow(from: THREE.BufferGeometry) {
	const g = new THREE.BufferGeometry();
	for (const [k, a] of Object.entries(from.attributes)) g.setAttribute(k, a);
	g.setIndex(from.index);
	g.morphAttributes = from.morphAttributes;
	g.morphTargetsRelative = true;
	return g;
}

const PART =
	/^(Head_[A-Z]|Arms|Shirt|Trousers|Decal_\w+?|Cap|Helmet|Umpire_Hat|Sun_Hat|Sunglasses|Towel|Shoes|(?:Keeper)?(?:Pad|Glove)_[LR])(_LOD\d)?(_\d+)?$/;
/** The loader splits a mesh with several materials into numbered pieces, sometimes under a group. */
function partName(mesh: THREE.Object3D): string {
	for (let o: THREE.Object3D | null = mesh; o; o = o.parent) {
		const m = PART.exec(o.name);
		if (m) return `${m[1]}${m[2] ?? ""}`;
	}
	throw new Error(`Unknown player part ${mesh.name}`);
}

/** Switches by apparent size, so that a long lens gets the detail it can see. */
class PropLod extends THREE.LOD {
	override update(camera: THREE.PerspectiveCamera) {
		const { zoom } = camera;
		camera.zoom = 0.22 / Math.tan((camera.fov * Math.PI) / 360);
		super.update(camera);
		camera.zoom = zoom;
	}
}
/** The bat and ball come with three levels of detail side by side. The distances are for a 25 degree lens. */
function lodProp(scene: THREE.Object3D): THREE.Object3D {
	const lod = new PropLod();
	const meshes: THREE.Object3D[] = [];
	scene.traverse((o) => {
		if ((o as THREE.Mesh).isMesh) meshes.push(o);
	});
	for (const m of meshes) {
		m.castShadow = true;
		m.receiveShadow = true;
		lod.addLevel(m, m.name.endsWith("LOD2") ? 34 : m.name.endsWith("LOD1") ? 11 : 0);
	}
	return lod;
}

/**
 * Arms round shoulders: the left hand goes over the shoulders of whoever is on the left, and the right hand under their
 * arm to the small of the back on the right, so no two arms want the same place. In the space of a bone of the other's.
 */
const EMBRACE: ({ bone: string } & Laying)[] = [
	{
		bone: "chest",
		at: new THREE.Vector3(-0.02, 0.115, -0.128),
		into: new THREE.Vector3(0.1, 0, 1),
		along: new THREE.Vector3(1, -0.22, 0),
		elbow: new THREE.Vector3(0.1, 0.35, -1),
	},
	{
		bone: "spine",
		at: new THREE.Vector3(0.05, 0.05, -0.108),
		into: new THREE.Vector3(-0.15, -0.06, 1),
		along: new THREE.Vector3(-1, 0.12, 0),
		elbow: new THREE.Vector3(-0.1, -0.5, -1),
	},
];
/** With nobody there yet the hand waits by the thigh, in the space of their own clip. For the left hand. */
const WAITING: Laying = {
	at: new THREE.Vector3(0.235, 0.8, 0.09),
	into: new THREE.Vector3(-1, 0, -0.1),
	along: new THREE.Vector3(0, -1, 0.25),
	elbow: new THREE.Vector3(0.6, 0, -1),
};
/** Which way the hand goes from there to somebody's back: straight out behind. */
const BEHIND = new THREE.Vector3(0.3, 0.95, -0.55);
const laid: Laying = {
	at: new THREE.Vector3(),
	into: new THREE.Vector3(),
	along: new THREE.Vector3(),
	elbow: new THREE.Vector3(),
};

/** Seconds a hard follow-through runs fast, then hangs at the top. */
const THROUGH = 0.2;
const HANG = 0.35;

export interface Handshake {
	/** Where the palms meet, in the world. */
	at: THREE.Vector3;
	/** Which way this person's fingers point, in the world. */
	along: THREE.Vector3;
	/** How far the upper body turns to the other person, in radians, positive to the left. */
	turn: number;
	/** 0 with the arm at the side, 1 with the hands clasped. */
	weight: number;
}
export interface PlayOptions {
	/** Seconds over which the old movement dies away. */
	fade?: number;
	speed?: number;
	from?: number;
	/** Move the actor with the clip's recorded travel. Defaults to true for one-shot clips. */
	travel?: boolean;
	/** Clip time after which `speed` eases back to normal, so a rushed swing still finishes gracefully. */
	until?: number;
	/** Rate straight after `until`, for a follow-through that comes up fast, hangs, then settles at normal speed. */
	through?: number;
	/** Delivery height, optional clip-space line, and how far the feet have stepped across the crease. */
	stroke?: { height: number; line?: number; step: THREE.Vector3 };
	/** Bowling style, variation, effort, and length driving the Bowling MANN controller. */
	delivery?: BowlingDeliveryOptions;
	/** World position of a planned catch and its time within the clip. */
	receive?: { point: THREE.Vector3; grab: number };
	/** Where a standing player needs to set their feet, and by what clip time. */
	steps?: { to: THREE.Vector3; heading: number; until: number };
	/** Look at a specific point instead of tracking the ball. */
	focus?: THREE.Vector3;
	/** Trunk leaning to the actor's left, in radians, or to the right for a left-hander. */
	lean?: number;
	/** Shake hands. Everything here may change from frame to frame. */
	shake?: Handshake;
	/** Whoever is on the left and on the right in a huddle, to put an arm round once they are there. */
	beside?: [left: Actor, right: Actor];
	/** Nobody else is moving them: whatever pace they have beyond the clip's own, they lose over the next step or two. */
	coast?: boolean;
	/** Clip to settle into afterwards. */
	next?: string;
}

interface Detail {
	always: THREE.SkinnedMesh[];
	hat: THREE.SkinnedMesh[];
	bare: THREE.SkinnedMesh[];
	/** Close-up heads, whose expression moves. */
	face: THREE.SkinnedMesh[];
}
interface ActorParts {
	costume: Costume;
	side: Side;
	player?: Player;
	heavy?: boolean;
	details: Detail[];
	/** Stand-ins which cast the shadow: a nearer and a farther one. */
	shadows: { mesh: THREE.SkinnedMesh; far: boolean; hat: boolean }[];
	own: (THREE.Material | THREE.Texture)[];
	blob: THREE.Mesh;
	wear?: { dirt: THREE.IUniform<number>; sweat: THREE.IUniform<number> };
}

/** Loose cloth: a point on a spring that lags behind the bone it hangs from. */
interface Flap {
	bone: number;
	parent: number;
	dir: THREE.Vector3;
	at: THREE.Vector3;
	speed: THREE.Vector3;
	x: THREE.Vector3;
	v: THREE.Vector3;
	drag: number;
	limit: number;
}

const V = () => new THREE.Vector3();
const [v1, v2, v3] = [V(), V(), V()];
const [q1, q2] = [new THREE.Quaternion(), new THREE.Quaternion()];
const headInChest = new THREE.Quaternion();
const m3 = new THREE.Matrix4();

export class Actor {
	readonly group = new THREE.Group();
	readonly player?: Player;
	readonly costume: Costume;
	readonly side: Side;
	readonly bones: THREE.Bone[];
	readonly lefty: boolean;
	/** Size against the 1.80 m model. */
	readonly stature: number;
	readonly width: number;
	/** Deterministic per-player motion personality (backlift, stance, arm slot, cadence). */
	readonly personality: PlayerPersonality;
	heading = 0;
	/** Radians a second they are turning at, and the heading that was measured from. */
	spin = 0;
	private faced = 0;
	/** The turn they are in the middle of, which they finish by themselves if nobody says otherwise. */
	private aim?: { to: number; rate: number; fresh: boolean };
	/** How far the shoulders are ahead of the hips in a turn. */
	private twist = 0;
	hidden = false;
	/** Current clip and its local time. */
	clip = "";
	time = 0;
	/** What the eyes and head follow, in world space. */
	watch?: THREE.Vector3;
	/** 0-1 match tension / crowd mood driving non-looping on-field life. */
	ambientMood = 0.25;
	private readonly kit: PlayerKit;
	private readonly seed: number;
	/** Their own place in everything that goes round and round, from 0 to 1. */
	private readonly beat: number;
	private readonly parts: ActorParts;
	private readonly wear: { dirt: THREE.IUniform<number>; sweat: THREE.IUniform<number> };
	private readonly pose: Pose;
	private readonly feet = new Footing();
	private wasAfoot = false;
	private steps?: Footsteps;
	/** How far through a step across they are, from 0 to 1, and which way along the clip's X. */
	private readonly crab = { phase: 0, way: 1, moving: false, by: 0 };
	/** Which way the feet turn over: 1 forwards, -1 backwards, and in between while they change. */
	private readonly gait = { to: 1, now: 1 };
	/** Strides still to go to the one `hitStride` is after. */
	private need = 0;
	/** Legs that keep running under a body which is doing something else, and how far round the stride points. */
	private readonly under = { pose: undefined as Pose | undefined, clip: "", time: 0, weight: 0, way: 0, back: false };
	/** Where the last clip was in its cycle when this one took over. */
	private readonly last = { phase: 0, striding: false, fresh: false };
	/** Metres a second over the ground that the clip itself accounts for. */
	private readonly own = V();
	private readonly reaction = new ReactionController();
	private readonly lifeModel: LifeController;
	private readonly bowlingModel = new BowlingController();
	private readonly inertia: Inertia;
	private readonly flaps: Flap[];
	private readonly muscles: Muscles;
	private readonly flesh: ReturnType<typeof fleshy>;
	private readonly at: Record<string, number>;
	private readonly axes: Record<string, THREE.Vector3>;
	private motion?: Motion;
	private blend?: BlendWeights;
	private readonly blendClips: Motion[] = [];
	private readonly cpScratch: [number, number, number] = [0, 0, 0];
	private speed = 1;
	/** Seconds since `until`. */
	private after = 0;
	private cue?: number;
	private stride = 1;
	private chaseTime = Infinity;
	private options: PlayOptions = {};
	/** How far each arm is round whoever is beside them, and how far the two have left the clip for it. */
	private readonly embrace = { held: [0, 0] as [number, number], on: 0, fresh: false };
	/** From where the hands are in a dive to where they met the ball. */
	private carried?: THREE.Vector3;
	/** Hands still going after a ball that has just got away from them. */
	private snatch?: { ball: THREE.Vector3; at: THREE.Vector3; t: number; seconds: number };
	private readonly lastRoot = V();
	private startHeading = 0;
	private readonly socketBat: THREE.Object3D;
	private readonly socketBall: THREE.Object3D;
	private readonly head: THREE.Object3D;
	private readonly blob: THREE.Mesh;
	private readonly was = V();
	/** Metres a second over the ground, smoothed. */
	readonly velocity = V();
	/** What is left of the pace they had before a clip that nobody else moves them in. */
	private readonly coast = V();
	/** How soon that is lost. Someone in the middle of a run needs another stride or two. */
	private drag = 5;
	private readonly lean = V();
	/** The lean asked for by the clip, eased in and out. */
	private tilt = 0;
	private bat?: THREE.Object3D;
	private batBlur?: BatBlur;
	private finished = false;
	private bare = false;
	/** Pieces of them that may never have been drawn. */
	private raw: THREE.SkinnedMesh[];
	private readonly look = { yaw: 0, pitch: 0, eyeYaw: 0, eyePitch: 0 };
	private readonly lastWatch = V();
	/** How much an umpire cares about the ball: all of it in play, then their eyes wander. */
	private interest = 0;
	private life: number;
	private blinkAt: number;
	private saccadeAt = 0;
	private saccadeYaw = 0;
	private saccadePitch = 0;
	private flinchLevel = 0;
	private duck?: { age: number; duration: number; sway: number };
	private readonly mood: Expression = { blink: 0, jawOpen: 0, smile: 0, effort: 0 };

	constructor(kit: PlayerKit, model: THREE.Object3D, bones: THREE.Bone[], parts: ActorParts) {
		this.kit = kit;
		this.parts = parts;
		this.wear = parts.wear ?? { dirt: { value: 0 }, sweat: { value: 0 } };
		this.player = parts.player;
		this.costume = parts.costume;
		this.side = parts.side;
		this.capOff(false);
		this.lefty = (parts.costume === "batter" ? parts.player?.hand : parts.player?.bowl?.arm) === "L";
		this.bones = bones;
		if (parts.costume === "batter") this.padding = new Padding(kit.arms, kit.legs, bones.length);
		const seed = [...(parts.player?.id ?? parts.costume)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
		this.seed = seed;
		this.beat = (seed * 0.6180339887) % 1;
		// Each build has its own half of the height range. Partners in a high five or a hug
		// still have to reach each other, so the range itself stays narrow.
		this.stature = parts.player ? 0.972 + (((seed % 101) / 101) * 0.5 + BUILDS[parts.player.build].tall) * 0.056 : 0.98;
		const build = 0.975 + (((seed >>> 7) % 101) / 101) * 0.055;
		this.width = this.stature * build;
		model.scale.set(this.width, this.stature, this.width);
		// The same build drives the silhouette and the moving soft tissue.
		const fat = parts.player
			? BUILDS[parts.player.build].fat
			: parts.heavy
				? 1
				: clamp((build - 1) / 0.03 + ((((seed >>> 13) % 101) / 101) * 2 - 1) * 0.35, -0.8, 1);
		this.muscles = new Muscles(kit.rig, fat, parts.costume === "batter" || parts.costume === "keeper");
		this.flesh = parts.details.flatMap((d) => fleshy(d.always));
		this.raw = [
			...parts.details.flatMap((d) => [...d.always, ...d.hat, ...d.bare]),
			...parts.shadows.map((s) => s.mesh),
		];
		this.life = (seed % 1000) / 100;
		this.blinkAt = this.life + 1;
		this.group.add(model);
		const n = kit.rig.names.length;
		this.pose = new Pose(n);
		this.personality = personalityOf(parts.player, this.seed);
		if (this.costume === "batter") this.tapping = new Tapping(this.seed);
		const lifeRole: LifeRole =
			this.costume === "batter" ? 1 : this.costume === "keeper" ? 2 : this.costume === "umpire" ? 3 : 0;
		this.lifeModel = new LifeController(lifeRole, this.seed);
		this.inertia = new Inertia(n);
		this.plain = new Pose(n);
		this.tuck = new Tuck(
			kit.arms,
			n,
			this.costume === "batter" ? "pads" : this.costume === "keeper" ? "keeper" : "none",
		);
		this.at = Object.fromEntries(kit.rig.names.map((b, i) => [b, i]));
		const axis = (a: string, b: string) => {
			let v = V();
			for (let i = this.at[b] as number; kit.rig.names[i] !== a; ) {
				v = v.add(kit.rig.rest[i] as THREE.Vector3);
				i = bones.indexOf((bones[i] as THREE.Bone).parent as THREE.Bone);
			}
			return v.normalize();
		};
		this.axes = {
			armL: axis("upperarm_L", "forearm_L"),
			armR: axis("upperarm_R", "forearm_R"),
			foreL: axis("forearm_L", "hand_L"),
			foreR: axis("forearm_R", "hand_R"),
			thighL: axis("thigh_L", "shin_L"),
			thighR: axis("thigh_R", "shin_R"),
		};
		const flap = (bone: string, parent: string, dir: THREE.Vector3, drag: number, limit: number): Flap => ({
			bone: this.at[bone] as number,
			parent: this.at[parent] as number,
			dir,
			at: V(),
			speed: V(),
			x: V(),
			v: V(),
			drag,
			limit,
		});
		const down = new THREE.Vector3(0, -1, 0);
		this.flaps = [
			flap("sleeve_L", "upperarm_L", this.axes.armL as THREE.Vector3, 1, 0.42),
			flap("sleeve_R", "upperarm_R", this.axes.armR as THREE.Vector3, 1, 0.42),
			...["hem_F", "hem_B", "hem_L", "hem_R"].map((h) => flap(h, "hips", down, 0.7, 0.34)),
		];
		this.socketBall = bones[this.at.socket_ball as number] as THREE.Object3D;
		this.head = bones[this.at.head as number] as THREE.Object3D;
		this.socketBat = new THREE.Object3D();
		this.socketBat.name = "batGrip";
		(bones[this.at[this.lefty ? "hand_R" : "hand_L"] as number] as THREE.Object3D).add(this.socketBat);
		this.blob = parts.blob;
		this.group.add(this.blob);
	}

	giveBat() {
		if (this.bat) return;
		this.bat = this.kit.bat.clone();
		this.socketBat.add(this.bat);
		this.batBlur = new BatBlur(this.bat);
		this.group.add(this.batBlur.object);
	}
	/** Bowlers hand their cap to the umpire before an over. */
	capOff(off: boolean) {
		this.bare = this.costume === "fielder" && (off || !!this.player?.details.includes("bald"));
	}
	get done() {
		return this.finished;
	}
	/** Half the fielders wait with their hands on their knees. */
	private variant(name: string) {
		return name === "ready" && this.seed % 2 && this.costume === "fielder" ? "ready_2" : name;
	}
	/** Whether this player is seen in a clip as in a mirror. */
	flips(clip: string) {
		return this.lefty && !RIGHT_HANDED.test(clip);
	}
	infoOf(name: string): ClipInfo {
		const i = this.kit.info[this.variant(name)];
		if (!i) throw new Error(`No clip ${name}`);
		return i;
	}

	play(name: string, o: PlayOptions = {}): this {
		const info = this.infoOf(name);
		const motion = this.kit.motions.get(this.variant(name));
		if (!motion) return this;
		if (this.clip === name && info.loop) {
			this.speed = o.speed ?? 1;
			return this;
		}
		let from = o.from ?? (LULLS.test(name) && info.loop ? this.beat * info.duration : 0);
		// Either foot first out of a standing start.
		if (o.from === undefined && name === "walk" && !STRIDES.test(this.clip) && this.beat > 0.5)
			from = info.duration / 2;
		// Align gait changes via DeepPhase manifold when available, falling back to proportional phase.
		if (o.from === undefined && STRIDES.test(name) && STRIDES.test(this.clip)) {
			const matched = this.kit.neural?.matchPhase(this.variant(this.clip), this.time, this.variant(name));
			from = matched ?? (this.time / this.infoOf(this.clip).duration) * info.duration;
		}
		if (o.from === undefined && name === "bat_run" && this.clip === "bat_turn") from = OFF_THE_TURN * info.duration;
		// Out of a run the legs carry on from the same step, and back into one likewise.
		if (STRIDES.test(this.clip) && !STRIDES.test(name)) {
			this.under.clip = "";
			this.last.striding = true;
			this.last.phase = this.time / this.infoOf(this.clip).duration;
		} else if (!STRIDES.test(this.clip)) this.last.striding = false;
		let carry = false;
		// A bowler runs through on drawn steps. The legs go on from those as well.
		const pace = Math.hypot(this.velocity.x, this.velocity.z);
		if (this.drawn && this.costume !== "batter" && !STRIDES.test(name) && pace > 0.9) {
			this.under.clip = pace > 4.2 ? "sprint" : "jog";
			this.under.time = this.strideOf(this.under.clip);
			this.under.weight = smoothstep(0.9, 2.2, pace);
			carry = true;
		}
		this.last.fresh = true;
		if (o.fade === 0) {
			this.feet.cut = true;
			// These two go on from the very pose they take over.
			if (!/^(gather|throw)_/.test(name)) this.snap = true;
		}
		if (o.from === undefined && STRIDES.test(name) && this.under.weight > 0.3)
			from = (this.under.time / this.infoOf(this.under.clip).duration) * info.duration;
		this.chaseTime = Infinity;
		this.ahead.set(0, 0, 0);
		this.feet.leave();
		if (!(name === "catch_prone_hold" && /^dive_/.test(this.clip)) && !name.startsWith("gather_"))
			this.reaction.reset();
		const fade = this.motion ? (o.fade ?? 0.25) : 0;
		this.inertia.begin(fade * 1.35, carry);
		this.drag = carry ? 3 : 5;
		this.feet.gentle = carry;
		this.carried = undefined;
		this.motion = motion;
		this.clip = name;
		// The next clip blends in from wherever the bat was.
		this.tapped = 0;
		this.time = from;
		this.cue = undefined;
		this.speed = o.speed ?? 1;
		this.after = 0;
		this.options = { travel: !info.loop, ...o };
		this.steps = undefined;
		if (o.steps && o.steps.until > from) {
			const { to, heading, until } = o.steps;
			const { legs } = this.kit;
			const start = legs.footprints(this.pose, this.group.position, this.heading, this.width);
			const landing = new Pose(this.bones.length);
			motion.sample(until, landing);
			if (this.flips(name)) mirror(landing, this.kit.rig);
			const end = legs.footprints(landing, to, heading, this.width);
			// Open towards the ball, or finish the stride already in the air.
			const across = v1.copy(to).sub(this.group.position).applyAxisAngle(UP, -heading).x;
			const lift = start[0].at.y - start[1].at.y;
			const lead = (Math.abs(lift) > 0.06 ? lift : across) > 0 ? 0 : 1;
			this.steps = { start, end, lead, from, until };
		}
		this.embrace.held.fill(0);
		this.embrace.on = 0;
		// After a cut they are all there already.
		this.embrace.fresh = !fade;
		this.blend = undefined;
		this.blendClips.length = 0;
		if (info.blendSpace && o.stroke) {
			const line = o.stroke.line ?? info.blendSpace.lines[1];
			const clipX = Math.min(line, NEAREST[name] ?? line);
			const clipY = o.stroke.height / this.stature;
			const resolved = resolveBlend(info.blendSpace, clipX, clipY);
			const clips: Motion[] = [];
			for (let k = 0; k < resolved.count; k++) {
				const m = this.kit.motions.get(resolved.nodes[k].clip);
				if (m) clips.push(m);
			}
			if (clips.length === resolved.count) {
				this.blend = resolved;
				this.blendClips.push(...clips);
			}
		}
		this.finished = false;
		this.startHeading = this.heading;
		rootAt(info, from, this.lastRoot, this.blend);
		this.coast.set(0, 0, 0);
		if (o.coast && fade) this.beyond(from);
		this.foresee(from);
		// Diving and sliding accumulate grass & clay stains on the kit.
		if (/^(dive_|rope_dive|catch_prone_hold)$/.test(name)) this.soil(0.36);
		else if (/^(catch_slip_[LR]|catch_roll)$/.test(name)) this.soil(0.3);
		else if (/^(slide_stop|bat_slide|keep_take_[LR])$/.test(name)) this.soil(0.28);
		return this;
	}

	/** Accumulate turf/clay dirt on this player's kit (0..1). */
	soil(amount: number) {
		this.wear.dirt.value = clamp(this.wear.dirt.value + amount, 0, 1);
	}
	/** Current accumulated kit dirt (0..1). */
	get dirt(): number {
		return this.wear.dirt.value;
	}
	/** Set skin sweat sheen (0..1) from bowling workload or innings duration. */
	setSweat(amount: number) {
		this.wear.sweat.value = clamp(amount, 0, 1);
	}
	get sweat(): number {
		return this.wear.sweat.value;
	}
	/** Trigger a brief close-up grimace/flinch on edges, drops, beaten deliveries, or bouncers. */
	flinch(intensity = 0.85) {
		this.flinchLevel = Math.max(this.flinchLevel, clamp(intensity, 0, 1));
	}
	/** Trigger a biomechanical bouncer duck & sway when leaving a high short-pitched delivery. */
	duckBouncer(duration = 0.85, sway = 1) {
		this.duck = { age: 0, duration: Math.max(0.35, duration), sway };
		this.flinch(0.7);
	}
	/** Move this many metres along the ground's X, and its Z, with the feet stepping across under the body. */
	sidle(by: number, along = 0) {
		this.group.position.x += by;
		this.group.position.z += along;
		if (this.costume === "batter") this.shifted ||= WAITS.test(this.clip);
		else this.crab.by += by;
	}

	/** Step round on the spot rather than swivel. `by` is the angle still to turn. */
	pivot(by: number) {
		if (Math.abs(by) < 0.9 || !/^(ready|idle)/.test(this.clip)) return;
		this.play(by > 0 !== this.lefty ? "turn_left" : "turn_right", { fade: 0.2, travel: false, next: "ready" });
	}
	/** The angle to a heading, round the way they are already going if it is nearly behind them. */
	private round(to: number) {
		const by = wrapAngle(to - this.heading);
		return Math.abs(by) > 2.8 && by * this.spin < -0.5 ? by - Math.sign(by) * 2 * Math.PI : by;
	}
	/**
	 * Turn towards a heading as a body does: gathering pace, no faster than `rate` radians a second, and easing out of it.
	 * Everything that turns a player goes through this or `faceBy`. Changing `heading` at a fixed rate looks like a
	 * turntable.
	 */
	face(to: number, dt: number, rate = 8) {
		if (dt <= 0) return;
		this.aim = { to, rate, fresh: true };
		const by = this.round(to);
		const push = rate * 6;
		const far = Math.abs(by);
		const want = Math.sign(by) * Math.min(rate, far * 10, Math.sqrt(2 * push * far));
		this.spin += clamp(want - this.spin, -push * dt, push * dt);
		if (far < 0.004 && Math.abs(this.spin) < 0.3) {
			this.heading = to;
			this.spin = 0;
		} else this.heading += this.spin * dt;
	}
	/** Turn to a heading in the next `left` seconds, going on smoothly from any turn they are in. */
	faceBy(to: number, left: number, dt: number) {
		if (dt <= 0) return;
		if (left <= dt) return this.face(to, dt);
		this.aim = undefined;
		const k = dt / left;
		this.heading += this.spin * left * k * (1 - k) ** 2 + this.round(to) * k * k * (3 - 2 * k);
	}
	/** Standing still, keep an eye on something in this direction. The head goes first, and the feet only when they must. */
	attend(to: number, dt: number, keen = false) {
		if (dt <= 0) return;
		const by = this.round(to);
		const far = Math.abs(by);
		if (Math.abs(this.spin) < 0.25 && far < (keen ? 0.12 : GLANCE)) {
			if (!this.aim) return;
		} else if (!keen) this.pivot(by);
		const turning = this.clip.startsWith("turn_");
		this.face(to, dt, keen ? 6 : turning ? 4.4 : 3.4);
		if (far > 0.08) return;
		this.aim = undefined;
		if (turning && !this.finished) this.play("ready", { fade: 0.3 });
	}
	/** One of three ways to stand about, fixed for each player so a side never moves in step. */
	loiter(o: PlayOptions = {}) {
		const n = [...(this.player?.id ?? "")].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
		const name = ["idle", "idle_2", "idle"][n % 3] as string;
		return this.play(name, { from: ((n % 97) / 97) * this.infoOf(name).duration, ...o });
	}
	/** Sample a precise clip time on the next update, including the frame
	 * that starts the action. The game clock runs before the skeletons. */
	sync(time: number) {
		this.cue = time;
	}
	/** The ball is out of the hands: they go after it for a moment, always a little behind. Pass its live position. */
	grasp(ball: THREE.Vector3, seconds: number) {
		this.snatch = { ball, at: ball.clone(), t: 0, seconds };
	}
	/** Trigger a Phase 3 AMP physical bat-ball recoil / blade deflection / yorker crouch. */
	reactToImpact(opts: BatImpactOptions) {
		this.reaction.triggerBatImpact(opts, this.heading, this.lefty);
	}

	/** Trigger a Phase 3 AMP momentum-scaled turf-impact absorption on a dive or slide. */
	reactToDive(opts: DiveImpactOptions) {
		this.reaction.triggerDiveImpact(opts, this.lefty);
	}

	/** Whether an AMP physical impact or dive-absorption reaction is currently active. */
	get reactionActive(): boolean {
		return this.reaction.active;
	}

	/** Count their heading from another direction, with the body left as it is, for a clip that starts out facing that way. */
	reface(by: number) {
		this.heading += by;
		this.faced += by;
		this.aim = undefined;
		this.group.rotation.y = this.heading;
		this.inertia.turn(this.at.hips as number, -by);
	}

	/** Take over the clip's own travel from whoever was placing the player. */
	carryOn(next = this.options.next) {
		this.options.travel = true;
		this.options.next = next;
		rootAt(this.infoOf(this.clip), this.time, this.lastRoot, this.blend);
		this.beyond(this.time);
	}
	/** Take whatever pace they have over that of the clip from the moment `from` with them, to be lost by and by. */
	private beyond(from: number) {
		const info = this.infoOf(this.clip);
		this.coast.set(0, 0, 0);
		if (this.options.travel && !info.loop) {
			this.coast
				.copy(rootAt(info, from + 0.05, v2, this.blend))
				.sub(this.lastRoot)
				.setY(0);
			if (this.flips(this.clip)) this.coast.x *= -1;
			this.coast.multiplyScalar((this.speed * this.width) / 0.05).applyAxisAngle(UP, this.heading);
		}
		this.coast
			.subVectors(this.velocity, this.coast)
			.setY(0)
			.clampLength(0, this.drag < 5 ? 7 : 5);
	}
	setSpeed(v: number) {
		this.speed = v;
	}

	place(x: number, z: number, heading: number) {
		this.group.position.set(x, 0, z);
		this.heading = this.faced = heading;
		this.spin = this.twist = 0;
		this.aim = undefined;
		this.group.rotation.y = heading;
		this.was.copy(this.group.position);
		this.velocity.set(0, 0, 0);
		this.coast.set(0, 0, 0);
		this.lean.set(0, 0, 0);
		this.own.set(0, 0, 0);
		this.under.weight = this.under.way = 0;
		this.chaseTime = Infinity;
		this.berth.reset();
		this.over.set(0, 0, 0);
		this.shifted = false;
		this.feet.reset();
		this.stood = -1;
		this.reaction.reset();
	}

	/** A clip-space point (contact, release, grab) in world space, given where the root will be. */
	toWorld(p: readonly [number, number, number], heading = this.heading, at?: { x: number; z: number }): THREE.Vector3 {
		const v = new THREE.Vector3(
			(this.lefty ? -p[0] : p[0]) * this.width,
			p[1] * this.stature,
			p[2] * this.width,
		).applyAxisAngle(UP, heading);
		v.x += at?.x ?? this.group.position.x;
		v.z += at?.z ?? this.group.position.z;
		return v;
	}

	/** Convert a world ball impact point into clip-space lateral line X (inverse of `toWorld`). */
	clipLine(worldPoint: Vec3, heading = this.heading): number {
		v1.set(worldPoint.x - this.group.position.x, 0, worldPoint.z - this.group.position.z).applyAxisAngle(UP, -heading);
		return (this.lefty ? -v1.x : v1.x) / this.width;
	}

	/** Resolve 2D (line x height) blend-space weights for a batting stroke aimed at `(clipX, worldHeight)`. */
	blendFor(name: string, clipX: number, worldHeight: number): BlendWeights | undefined {
		const bs = this.infoOf(name).blendSpace;
		if (!bs) return undefined;
		const resolved = resolveBlend(bs, Math.min(clipX, NEAREST[name] ?? clipX), worldHeight / this.stature);
		for (let k = 0; k < resolved.count; k++) {
			if (!this.kit.motions.get(resolved.nodes[k].clip)) return undefined;
		}
		return resolved;
	}

	/** A low diving take happens later on the descent than a chest-high one. */
	grabPose(clip: string, height: number) {
		const info = this.infoOf(clip);
		let time = (info.events.grab ?? info.events.touch) as number;
		const point = new THREE.Vector3(...(info.grabPoint ?? info.touchPoint ?? [0, 0, 0]));
		if (LYING.test(clip) || clip === "rope_dive") {
			const motion = this.kit.motions.get(clip) as Motion;
			const sample = new Pose(this.bones.length);
			let best = Infinity;
			const [first, last] = reaching(clip) as [number, number];
			for (let frame = first; frame <= last; frame++) {
				motion.sample(frame / 30, sample);
				this.kit.arms.seat = 0;
				this.kit.arms.pocket(sample, v1);
				const error = Math.abs(v1.y * this.stature - height);
				if (error < best) {
					best = error;
					time = frame / 30;
					point.copy(v1);
				}
			}
		}
		return { time, point };
	}

	/** Pick a locomotion clip for this ground speed. */
	locomote(speed: number, idle = "ready", chasing = false) {
		this.gait.to = 1;
		// A committed chase starts with two short, quick pushes. Waiting
		// for top speed here would take the fielder through a walking cycle.
		if (chasing && speed >= 0.35 && /^(ready|idle|keep_crouch|turn_)/.test(this.clip)) {
			this.play("sprint", { fade: 0.12 });
			this.chaseTime = 0;
		}
		if (this.chaseTime < 0.65 && speed >= 0.35) return;
		// Let a pivot or a skid to a halt play out unless the player has to set off again.
		if (!this.finished && speed < 1.4 && /^(run_stop|turn_)/.test(this.clip)) return;
		if (speed < 0.35) {
			if (/^(jog|sprint)$/.test(this.clip)) this.play("run_stop", { fade: 0.14, travel: false, next: idle });
			else this.play(idle, { fade: 0.28 });
		} else {
			// Hysteresis, so a pace on the boundary does not flicker between two gaits.
			const up = this.clip === "sprint" ? 4.8 : 5.4;
			const name = speed < (this.clip === "jog" ? 2.1 : 2.5) ? "walk" : speed < up ? "jog" : "sprint";
			this.play(name, { fade: 0.18, speed: clamp(speed / (this.infoOf(name).speed ?? speed), 0.55, 1.6) });
		}
	}

	/** Back away at this ground speed without turning round. */
	retreat(speed: number) {
		this.gait.to = -1;
		// From a standstill the first step is already a backward one.
		if (!STRIDES.test(this.clip)) this.gait.now = -1;
		this.chaseTime = Infinity;
		const name = speed > (this.clip === "jog" ? 2.3 : 2.8) ? "jog" : "walk";
		this.play(name, { fade: 0.2, speed: clamp(speed / (this.infoOf(name).speed ?? speed), 0.55, 1.6) });
	}

	update(dt: number) {
		const { motion } = this;
		if (!motion) return;
		const info = this.infoOf(this.clip);
		const { until, through } = this.options;
		if (until !== undefined && this.time > until) {
			this.after += dt;
			if (through && this.after < THROUGH) this.speed = through;
			else {
				const to = through && this.after < THROUGH + HANG ? 0.45 : 1;
				this.speed += (to - this.speed) * (1 - Math.exp(-9 * dt * Math.max(1, this.speed)));
			}
		}
		let rate = this.speed;
		// Nobody breathes or sways in time with the next man.
		if (LULLS.test(this.clip)) rate *= 0.93 + 0.14 * ((this.beat * 7) % 1);
		// Feet turn over at the pace the body actually covers the ground, so they never skate. Going faster
		// lengthens the stride and shortens the time each foot is down; time in the air stays the same.
		let stride = 1;
		if (info.speed && STRIDES.test(this.clip)) {
			const pace = Math.hypot(this.velocity.x, this.velocity.z);
			if (pace > 0.4) {
				({ rate, stride } = this.turnover(this.clip, pace, this.kit.grounded(this.clip, this.time / info.duration)));
			}
		}
		if (this.chaseTime < 0.65) {
			// Lockie et al. (2014), Table 1. Two steps per loop. Scale
			// the stride to the actual ground travel, then blend into pace.
			const t = this.chaseTime;
			const hz = 4.05 + 0.11 * smoothstep(0.18, 0.3, t);
			const cadence = (hz * info.duration) / 2;
			const distance = this.group.position.distanceTo(this.was);
			const scale = dt > 0 ? distance / (dt * cadence * this.width * (info.speed ?? 1)) : stride;
			const mix = 1 - smoothstep(0.46, 0.65, t);
			rate += (cadence - rate) * mix;
			stride += (clamp(scale, 0.42, 1.05) - stride) * mix;
			this.chaseTime += dt;
		}
		const { gait } = this;
		// More steps over the same ground are shorter ones.
		if (gait.now > 0.5) stride /= gait.now;
		this.stride += (stride - this.stride) * Math.min(1, dt * (this.chaseTime < 0.65 ? 22 : 8));
		const before = this.time;
		if (!STRIDES.test(this.clip)) gait.to = gait.now = 1;
		else gait.now = damp(gait.now, gait.to, 14, dt);
		this.rate = rate * gait.now;
		this.time = this.cue ?? this.time + dt * this.rate;
		this.cue = undefined;
		if (info.loop) this.time = ((this.time % info.duration) + info.duration) % info.duration;
		else this.time = Math.min(this.time, info.duration);
		// The exported travel stays in the frame of the first step while the
		// body rotates: a bowler in the air, a batter going back for another run.
		const turn = TURNS.test(this.clip) && info.rootRotation;
		if (turn) {
			const f = (this.time / info.duration) * (turn.length - 1);
			const i = Math.min(Math.floor(f), turn.length - 2);
			const yaw = THREE.MathUtils.lerp(turn[i][1], turn[i + 1][1], f - i);
			this.heading = this.startHeading + (this.lefty ? -yaw : yaw);
		}
		if (this.options.travel && !info.loop) {
			const now = rootAt(info, this.time, v1, this.blend);
			v2.copy(now).sub(this.lastRoot);
			this.lastRoot.copy(now);
			if (this.flips(this.clip)) v2.x *= -1;
			v2.multiplyScalar(this.width).applyAxisAngle(UP, turn ? this.startHeading : this.heading);
			this.group.position.x += v2.x;
			this.group.position.z += v2.z;
		}
		if (this.coast.lengthSq() > 1e-5) {
			this.group.position.addScaledVector(this.coast, dt);
			this.coast.multiplyScalar(Math.exp(-this.drag * dt));
			this.ahead.multiplyScalar(Math.exp(-this.drag * dt));
		}
		// Nobody stops half way round because the ball went dead.
		if (this.aim && !this.aim.fresh && this.heading === this.faced && LOOSE.test(this.clip))
			this.face(this.aim.to, dt, this.aim.rate);
		if (this.aim) this.aim.fresh = false;
		if (dt > 0) {
			const spin = wrapAngle(this.heading - this.faced) / dt;
			// Any faster and they have been put there.
			this.spin = Math.abs(spin) < 20 ? spin : 0;
			this.faced = this.heading;
		}
		this.group.rotation.y = this.heading;
		this.sample(this.time, this.pose);
		this.plain.copy(this.pose);
		// The steps of an action are the ones it was drawn with, whatever the player's own habits do to the rest.
		if (!WAITS.test(this.clip)) this.shifted = this.clip === "bat_walk";
		this.drawn =
			BOWLS.test(this.clip) ||
			(this.costume === "batter" && !this.shifted && (info.contactPoint || DRAWN.test(this.clip)))
				? this.kit.legs.footprints(this.pose, v1.copy(this.group.position).add(this.ahead), this.heading, this.width)
				: undefined;
		if (!this.drawn) this.feet.leave();
		// Before the blend, which would otherwise not smooth these over from clip to clip.
		this.character(this.pose, this.clip, this.time, this.options.delivery);
		// A bowler runs through on the strides of the action itself.
		if (this.drawn) this.under.weight = 0;
		else if (this.afoot) this.legwork(info, before, dt);
		this.crabwise(dt);
		// Off their feet and on to the grass, from where the run has the legs.
		if (this.wasAfoot && !this.afoot && RUNS_INTO[this.clip]) {
			this.inertia.again(GOING_DOWN);
			this.under.weight = 0;
			this.own.set(0, 0, 0);
		}
		if (this.inertia.apply(this.pose, dt)) this.foretell();
		this.settle(dt);
		if (!info.loop && this.time >= info.duration - 0.02 && !this.finished) {
			this.finished = true;
			const { next, travel } = this.options;
			if (next) this.play(next, { fade: 0.35, coast: !!travel, next: next === "run_stop" ? "idle" : undefined });
		}
	}

	/** The clip in play by itself, at another moment of it as well. */
	private sample(time: number, out: Pose) {
		if (this.blend && this.blendClips.length > 0)
			blendMotions(this.blendClips, this.blend.weights, this.blend.count, time, out);
		else this.motion?.sample(time, out);
		if (this.infoOf(this.clip).speed && Math.abs(this.stride - 1) > 0.015) this.kit.legs.stretch(out, this.stride);
		if (this.flips(this.clip)) mirror(out, this.kit.rig);
	}

	/** Seconds of the clip that go by in one, as of late. */
	private rate = 1;
	/** Where the clip by itself puts the boots, if they are to go nowhere else. */
	private drawn?: Footprint[];
	/** Sent across the crease, or back into it, with the bat already up. From there on they step as they have to. */
	private shifted = false;
	/**
	 * Metres the body has yet to come over to where the clip in play has it. The feet are there already: they take their
	 * steps from the place it is going to, not from one that slides along beneath them.
	 */
	readonly ahead = new THREE.Vector3();

	/** The moment of a running clip at which the legs are most nearly where they are now, and going the same way. */
	private strideOf(clip: string) {
		const { legs, motions, rig } = this.kit;
		const { duration } = this.infoOf(clip);
		const motion = motions.get(clip) as Motion;
		const there = new Pose(this.bones.length);
		const flat = V();
		/** The boots as seen from the hips, and the same a moment before. */
		const boots = (p: Pose) => legs.footprints(p, flat, 0, 1).map(({ at }) => at.sub(v3.fromArray(p.hips)));
		const { now, before, step } = this.inertia.lately;
		const [here, was] = [boots(now), boots(before)];
		const at = (t: number) => {
			motion.sample(wrap(t, duration), there);
			if (this.flips(clip)) mirror(there, rig);
			return boots(there);
		};
		let [best, least] = [0, Infinity];
		for (let k = 0; k < 32; k++) {
			const t = (k / 32) * duration;
			const [on, ago] = [at(t), at(t - 1 / 60)];
			let off = 0;
			for (const i of [0, 1]) {
				off += on[i].distanceToSquared(here[i]);
				// Metres a second count for a twentieth of a metre each.
				const [a, b] = [on[i].clone().sub(ago[i]).multiplyScalar(60), here[i].clone().sub(was[i]).divideScalar(step)];
				off += 0.0025 * a.distanceToSquared(b);
			}
			if (off < least) [best, least] = [t, off];
		}
		return best;
	}

	/** How fast a running clip plays at this ground speed, and how long its strides are. `down`: how much of a foot is down. */
	private turnover(clip: string, pace: number, down: number) {
		const want = clamp(pace / ((this.infoOf(clip).speed as number) * this.stature), 0.5, 1.9);
		// Bowlers run in on short, quick steps.
		const stride = clamp(want ** 0.45, 0.8, clip === "bowl_run" ? 0.9 : 1.2);
		const rate = want / stride;
		return { stride, rate: rate > 1 ? 1 + (rate - 1) * (0.35 + 0.65 * down) : rate };
	}

	/**
	 * Strides, two steps each, that a clip takes over so many seconds at the ground speed `paceAt` gives for each moment.
	 * `phase` is how far through one it begins.
	 */
	stridesOver(clip: string, seconds: number, paceAt: (t: number) => number, phase = 0) {
		const { duration } = this.infoOf(clip);
		const slices = Math.ceil(seconds * 30);
		const each = seconds / slices;
		let strides = 0;
		for (let i = 0; i < slices; i++) {
			const pace = paceAt((i + 0.5) * each);
			const down = this.kit.grounded(clip, (phase + strides) % 1);
			strides += ((pace > 0.4 ? this.turnover(clip, pace, down).rate : 1) * each) / duration;
		}
		return strides;
	}

	/**
	 * Shorten or lengthen the stride a little, to be `phase` of the way through one, from 0 to 1, in so many seconds.
	 * `paceAt` is the ground speed so long from now.
	 */
	hitStride(phase: number, seconds: number, paceAt: (t: number) => number) {
		if (seconds < 0.04) return;
		const now = this.time / this.infoOf(this.clip).duration;
		const left = this.stridesOver(this.clip, seconds, paceAt, now);
		// The nearest stride that ends there. Close to the end there is no changing one's mind.
		const on = phase - now;
		const need = on + Math.round((left < 1.2 && this.need > 0 ? this.need : left) - on);
		this.need = need;
		this.gait.to = clamp(need / left, 0.82, 1.2);
	}

	/** A fielder on their feet. The solver in `Legs.tread` answers for where those are. */
	private get afoot() {
		if (this.costume === "umpire" || this.costume === "batter")
			return (AMBLES.test(this.clip) || !!this.drawn || this.shifted) && !this.crab.phase;
		return !SPRAWLED.test(this.clip) || this.runsIn > 0;
	}

	/** How much they are still running, on the way into a clip that ends up on the grass. */
	private get runsIn() {
		const going = RUNS_INTO[this.clip];
		return going ? 1 - smoothstep(going[0], going[1], this.time) : 0;
	}

	/**
	 * Legs for the pace the body is really going at. The stride points along the path, not where the chest faces. While a
	 * catch or anything else made for standing still is under way on the run, the legs run on beneath it.
	 */
	private legwork(info: ClipInfo, before: number, dt: number) {
		const { under, own, kit, pose, velocity, heading } = this;
		const striding = STRIDES.test(this.clip);
		if (!striding && dt > 0) {
			// Not over a jump to another moment of the clip.
			const ran = this.time - before;
			if (info.loop || this.clip.startsWith("turn_")) own.multiplyScalar(this.last.fresh ? 0 : Math.exp(-12 * dt));
			else if (ran > 0 && ran < 3 * dt) {
				v2.copy(rootAt(info, this.time, v3, this.blend)).sub(rootAt(info, before, v3, this.blend));
				if (this.flips(this.clip)) v2.x *= -1;
				v2.setY(0)
					.multiplyScalar(this.width / dt)
					.applyAxisAngle(UP, heading);
				own.lerp(v2, this.last.fresh ? 1 : 1 - Math.exp(-12 * dt));
			} else if (!this.last.fresh) own.multiplyScalar(Math.exp(-12 * dt));
			if (info.loop || ran > 0) this.last.fresh = ran >= 3 * dt && !info.loop;
		}
		v1.copy(velocity);
		const { runsIn } = this;
		if (!striding && !runsIn) v1.sub(own);
		const pace = Math.hypot(v1.x, v1.z);
		let way = pace > 0.3 ? wrapAngle(Math.atan2(v1.x, v1.z) - heading) : 0;
		if (striding) {
			under.weight = 0;
			if (this.gait.now < 0) way = wrapAngle(way + Math.PI);
			const to = Math.abs(way) < 1.4 ? clamp(way, -0.8, 0.8) * smoothstep(0.5, 1.3, pace) : 0;
			under.way = damp(under.way, to, 9, dt);
			if (Math.abs(under.way) > 0.01) strafe(pose, kit.rig, under.way);
			return;
		}
		// Straight across, nobody runs: the feet shuffle.
		const along = Math.abs(way) < Math.PI / 2 ? way : wrapAngle(way + Math.PI);
		// A clip that covers ground has strides of its own, and one with steps to take has those.
		const to = this.options.steps
			? 0
			: runsIn
				? smoothstep(0.9, 2.2, pace) * runsIn
				: smoothstep(0.9, 2.2, pace) *
					(1 - smoothstep(0.95, 1.35, Math.abs(along))) *
					(1 - smoothstep(0.8, 2, Math.hypot(own.x, own.z)));
		if (!under.clip) {
			// The step they were on, or a first one.
			under.clip = pace > 4.2 ? "sprint" : "jog";
			under.time = (this.last.phase % 1) * this.infoOf(under.clip).duration;
			under.weight = this.last.striding ? to : 0;
		} else under.weight = damp(under.weight, to, to > under.weight ? 16 : 9, dt);
		if (under.weight < 0.02) {
			if (!to) under.weight = 0;
			if (pace < 0.5) under.clip = "jog";
			return;
		}
		const gait = this.infoOf(under.clip);
		const want = clamp(pace / ((gait.speed as number) * this.stature), 0.3, 1.9);
		const stride = clamp(want ** 0.5, 0.55, 1.2);
		under.back = Math.abs(way) > Math.PI / 2;
		under.time = wrap(under.time + (dt * (under.back ? -want : want)) / stride, gait.duration);
		under.way = damp(under.way, clamp(along, -0.9, 0.9), 9, dt);
		under.pose ??= new Pose(this.bones.length);
		(kit.motions.get(under.clip) as Motion).sample(under.time, under.pose);
		if (Math.abs(stride - 1) > 0.015) kit.legs.stretch(under.pose, stride);
		if (this.flips(under.clip)) mirror(under.pose, kit.rig);
		runUnder(pose, under.pose, kit.rig, under.weight);
		strafe(pose, kit.rig, under.way * under.weight);
	}

	/** The player's own way of standing, batting and bowling this ball. */
	private character(pose: Pose, clip: string, time: number, delivery?: BowlingDeliveryOptions) {
		const { at, kit, lefty, personality } = this;
		const name = this.variant(clip);
		const { duration, events } = this.infoOf(clip);
		const sink = applyPersonality(pose, personality, name, time, duration, events.contact, at, lefty);
		// The knees bend, so that the feet stay on the ground.
		if (sink) kit.legs.stretch(pose, 1, sink);
		if (delivery) this.bowlingModel.apply(pose, name, time, duration, delivery, personality, at, lefty, kit.neural);
		if (this.duck) {
			const u = clamp(this.duck.age / this.duck.duration, 0, 1);
			const env = smoothstep(0, 0.24, u) * (1 - smoothstep(0.55, 1, u));
			if (env > 1e-3) {
				const flip = lefty ? -1 : 1;
				const sway = this.duck.sway * flip;
				kit.legs.stretch(pose, 1, 0.22 * env);
				turn(pose.q, at.spine as number, X, 0.34 * env);
				turn(pose.q, at.spine2 as number, X, 0.24 * env);
				turn(pose.q, at.chest as number, Z, 0.26 * env * sway);
				turn(pose.q, at.neck as number, X, 0.22 * env);
				turn(pose.q, at.head as number, Z, -0.18 * env * sway);
				// Keep bat & hands tucked safely low while ducking under a bouncer.
				turn(pose.q, at.upperarm_L as number, X, 0.24 * env);
				turn(pose.q, at.upperarm_R as number, X, 0.24 * env);
			}
		}
	}

	/** How far bowling this ball in their own way moves the hand from where the clip lets go, in metres across and up. */
	drift(clip: string, delivery: BowlingDeliveryOptions) {
		const { kit, lefty } = this;
		const release = this.infoOf(clip).events.release as number;
		const pose = new Pose(this.bones.length);
		(kit.motions.get(this.variant(clip)) as Motion).sample(release, pose);
		if (this.flips(clip)) mirror(pose, kit.rig);
		kit.arms.seat = 0;
		const was = kit.arms.ball(pose, lefty, V());
		this.character(pose, clip, release, delivery);
		const { x, y } = kit.arms.ball(pose, lefty, V()).sub(was);
		return { x: x * this.width, y: y * this.stature };
	}

	/** Layer the living details over the clip and hand the result to the bones. */
	/** The stance they took up last, and how much of it is left. Below zero they have just been put there, and it is all or nothing. */
	private stance?: Stance;
	private stood = 0;
	private settle(dt: number) {
		const { at, pose } = this;
		const { q } = pose;
		this.life += dt;
		if (this.duck) {
			this.duck.age += dt;
			if (this.duck.age >= this.duck.duration) this.duck = undefined;
		}
		this.balance(dt);
		if (this.parts.heavy && /^ump_(wide|six|noball|out)$/.test(this.clip)) this.signalPosture();
		// Breathing, deeper and slightly quicker after exertion.
		const fatigue = this.sweat;
		const breath = Math.sin(this.life * (1.9 + fatigue * 1.1)) * (0.011 + fatigue * 0.008);
		turn(q, at.chest as number, X, breath);
		turn(q, at.neck as number, X, -breath * 0.8);
		const { shake } = this.options;
		if (shake)
			for (const b of ["spine", "spine2", "chest"]) turn(q, at[b] as number, UP, (shake.turn * shake.weight) / 3);
		const clipName = this.variant(this.clip);
		const lifeMood = clamp(this.ambientMood + this.personality.idleEnergy * 0.14, 0, 1);
		this.lifeModel.step(dt, clipName, lifeMood, this.kit.neural);
		this.lifeModel.apply(pose, clipName, at, this.lefty);
		this.leadRound(dt);
		this.gaze(dt);
		if (this.reaction.active) {
			this.reaction.step(dt, this.kit.neural);
			this.reaction.apply(pose, this.kit.rig, at, this.lefty);
		}
		this.sidestep(dt);
		const stance = STANCES[this.clip];
		if (stance) this.stance = stance;
		// Taken up at once, and given up before the clip is over.
		const over = !stance || (this.options.next && this.time > this.infoOf(this.clip).duration - 0.3);
		const taken = over ? 0 : 1;
		this.stood = this.stood < 0 ? taken : this.stood + (taken - this.stood) * (1 - Math.exp(-(over ? 6 : 18) * dt));
		this.feet.eager = !over;
		// A batter waiting for the ball keeps the head level.
		this.feet.sink = this.shifted ? 0.06 : SINK;
		this.berth.lanes = over ? undefined : [stance.feet[0][0], -stance.feet[1][0]];
		if (this.stance && this.stood > 0.01) this.kit.legs.straddle(pose, this.stance, this.stood);
		const { berth } = this;
		if (berth.jumped) this.feet.reset();
		berth.shift(pose, this.group.position, this.heading, this.width, this.inertia.apart);
		berth.lean(pose, this.kit.rig, this.heading, this.inertia.apart);
		// Set the feet before a high catch adds its jump to the whole body.
		const steps = this.steps && this.time < this.steps.until ? this.steps : undefined;
		if (steps) {
			this.kit.legs.stepTo(pose, steps, this.time, this.group.position, this.heading, this.width);
			this.inertia.rememberOnly(pose, this.kit.legs.bones);
		}
		const { afoot } = this;
		// Something else has been placing them until now.
		if (afoot && !this.wasAfoot) this.feet.reset();
		this.wasAfoot = afoot;
		if (!afoot || this.drawn) for (const v of [...berth.had.feet, ...berth.had.knees]) v.set(0, 0, 0);
		// They start to move over all at once, and the foot they are putting down can't.
		this.over.lerp(berth.pace, 1 - Math.exp(-12 * dt));
		if (afoot) {
			this.feet.beside ??= berth;
			const { position } = this.group;
			const striding = STRIDES.test(this.clip);
			if (this.drawn) {
				this.kit.legs.follow(pose, this.feet, this.drawn, position, this.heading, this.width, dt, CLEAR);
			} else if (steps) this.kit.legs.stand(pose, this.feet, position, this.heading, this.width);
			else
				this.kit.legs.tread(
					pose,
					this.feet,
					position,
					this.heading,
					this.width,
					(striding || this.runsIn ? v1.copy(this.velocity) : v1.subVectors(this.velocity, this.own)).add(this.over),
					dt,
					striding || this.under.weight > 0.5 || Math.hypot(this.own.x, this.own.z) > 1.5,
					this.spin,
				);
			// Whatever comes next starts from where the feet really are.
			this.inertia.rememberOnly(pose, this.kit.legs.bones);
		}
		const { snap } = this;
		this.contacts(dt);
		if (shake && shake.weight > 0) {
			v2.copy(shake.along).applyAxisAngle(UP, -this.heading);
			this.kit.arms.shake(pose, this.toClip(v1.copy(shake.at)), v2, shake.weight);
			this.inertia.remember(pose);
		}
		if (this.options.beside) this.huddle(this.options.beside, dt);
		this.collide(dt);
		this.clasp(dt);
		if (afoot) {
			// Settled already.
		} else if (steps) {
			this.feet.reset();
		} else if (
			STRIDES.test(this.clip) ||
			/^(pickup_run|catch_run|run_stop|turn_left|turn_right|throw_over|throw_under|throw_turn|pickup_still|gather_.*)$/.test(
				this.clip,
			)
		) {
			const maxSlide = /^(turn_|throw_|gather_|pickup_still)/.test(this.clip) ? 0.07 : 0.11;
			this.kit.legs.plant(pose, this.feet, this.group.position, this.heading, this.width, maxSlide);
			// Whatever comes next starts from where the feet really are.
			this.inertia.rememberOnly(pose, this.kit.legs.bones);
		} else {
			this.feet.reset();
			if (
				/^(bat_stance|bat_trigger|bat_idle|ready|ready_2|keep_crouch|ump_idle|leave|defend_front|defend_back|idle)/.test(
					this.clip,
				)
			) {
				this.kit.legs.ground(pose);
			}
		}
		const wild = !afoot && SPRAWLED.test(this.clip);
		if (snap) {
			this.feet.unscrape();
			this.feet.spread.known = false;
		}
		this.kit.legs.apart(
			pose,
			this.plain,
			this.feet,
			this.group.position,
			this.heading,
			this.width,
			dt,
			this.costume === "batter" || this.costume === "keeper",
		);
		this.kit.legs.unstick(pose, this.feet, this.group.position, this.heading, this.width, dt, wild);
		this.kit.legs.flex(pose);
		this.tuck.apply(pose, dt, snap, this.moment(this.gripped, this.time), () => this.steady(this.plain));
		this.embody(dt, breath);
		this.express(dt);
	}

	/** Put the pose on the bones, with all that follows from it by itself: skin that shares a twist, cloth and muscles. */
	private embody(dt: number, breath: number) {
		const { at, pose, bones } = this;
		const { q } = pose;
		for (const [twist, bone, axis] of [
			["upperarm_twist_L", "upperarm_L", "armL"],
			["upperarm_twist_R", "upperarm_R", "armR"],
			["thigh_twist_L", "thigh_L", "thighL"],
			["thigh_twist_R", "thigh_R", "thighR"],
		] as const) {
			const a = this.axes[axis] as THREE.Vector3;
			setTurn(q, at[twist] as number, a, -sharedTwist(q, at[bone] as number, a));
		}
		for (const s of ["L", "R"] as const) {
			const a = this.axes[`fore${s}`] as THREE.Vector3;
			setTurn(q, at[`forearm_twist_${s}`] as number, a, sharedTwist(q, at[`hand_${s}`] as number, a));
		}
		if (dt > 0) for (const f of this.flaps) this.flutter(f, Math.min(dt, 1 / 30));
		this.muscles.wobble(bones, Math.min(dt, 1 / 30));
		this.muscles.flex(q, dt, breath * 7);

		for (let i = 0; i < bones.length; i++) (bones[i] as THREE.Bone).quaternion.fromArray(q, i * 4);
		(bones[0] as THREE.Bone).position.fromArray(pose.hips);
		this.kit.rig.clavicles.forEach((b, i) => {
			(bones[b] as THREE.Bone).position.fromArray(pose.shoulders, i * 3);
		});
		const bat = this.kit.rig.bat;
		this.socketBat.position.fromArray(pose.bat);
		this.socketBat.quaternion.fromArray(q, ((this.lefty ? this.at.socket_bat : bat) as number) * 4);
	}

	/** Hold a pose made by hand, with a face to go with it, in photo mode. Such a player is never sent `update`. */
	strike(p: Pose, face: Readonly<Expression>) {
		this.pose.copy(p);
		this.embody(0, 0);
		Object.assign(this.mood, face);
		this.wearFace();
	}

	/** Both hands open for a ball on its way into them, and close round it. After anything else that moves the arms. */
	private clasp(dt: number) {
		const { kit, pose, clip, options } = this;
		if (!options.receive || /drop|parry/.test(clip)) return;
		const t = this.time - options.receive.grab;
		// The clip's own hands take over again before a throw.
		const kept = /^(gather|pickup)_/.test(clip) ? 1 - smoothstep(0.12, 0.3, t) : 1;
		const open = smoothstep(-0.34, -0.12, t) * kept;
		if (open <= 0) return;
		const shut = smoothstep(-0.025, 0.06, t) * kept;
		const k = t < 0 || dt <= 0 ? 1 : 1 - Math.exp(-22 * dt);
		kit.arms.clasp(
			pose,
			this.lefty,
			!ONE_HAND.test(clip),
			open,
			shut,
			this.bends,
			k,
			this.costume === "keeper" ? 0.007 : 0,
		);
		this.inertia.rememberOnly(pose, kit.arms.fingers);
	}

	/** Room made for whoever is standing too close. */
	readonly berth = new Berth();
	/** How fast that takes them aside, as far as their feet are concerned. */
	private readonly over = V();
	/** How ready they are to go out of somebody's way. */
	get yields() {
		// Batters and umpires hold their line. The fielders go round them.
		if (this.costume === "umpire" || this.costume === "batter") return 0;
		if (!this.afoot || HOISTED.test(this.clip) || BOWLS.test(this.clip)) return 0;
		// Their feet have somewhere to be, or their hands are at the stumps.
		return this.steps || this.clip === "keep_stump" ? 0.1 : 1;
	}
	/** Whether they can choose where their feet go. Drawn steps are already spoken for. */
	get nimble() {
		return this.afoot && !this.steps && !this.drawn ? 1 : 0;
	}
	/** Somebody they are on their way up to. */
	meets?: Actor;
	/** Whoever is close enough to touch. The stage keeps this up to date. */
	near: readonly Actor[] = [];
	private readonly order = made++;
	private solid?: Solid[];
	private solidFor = false;
	private pads?: Solid[];
	/** Where the body and its limbs are in the world, as last posed. */
	get solids() {
		this.solid ??= Shape.solids();
		if (!this.solidFor) {
			this.kit.arms.shape.read(this.pose, this.solid);
			for (const s of this.solid) s.place(this.group.position, this.heading, this.width, this.stature);
			this.solidFor = true;
		}
		return this.solid;
	}
	private readonly around: Solid[] = [];
	/** How each bone of the arms is turned out of the way at the moment, and whether to go straight there. */
	private readonly dodge = Array.from({ length: 6 }, () => new THREE.Quaternion());
	private dodged = false;
	private snap = true;
	/**
	 * Arms go round bodies, not through them: first the player's own, then those of whoever is near. Of two arms that
	 * meet, one gives way.
	 */
	private collide(dt: number) {
		const { kit, pose, around, options, clip, dodge } = this;
		const { bones, shape } = kit.arms;
		this.solidFor = false;
		const info = this.infoOf(clip);
		const thick = this.costume === "keeper" ? 0.02 : this.costume === "batter" ? 0.018 : 0;
		const held = 1 - this.taking;
		const free = [held, held * (1 - (options.shake?.weight ?? 0))] as [number, number];
		for (const [i, b] of bones.entries()) (raw[i] as THREE.Quaternion).fromArray(pose.q, b * 4);
		let met = 0;
		const fields = this.costume === "fielder" || this.costume === "keeper";
		if (fields && this.afoot && !/^(bowl_|throw_|gather_|pickup_)/.test(clip)) {
			this.solid ??= Shape.solids();
			shape.read(pose, this.solid);
			const own = this.solid.filter((s) => s.part === "trunk" || s.part === "leg");
			met = kit.arms.clear(pose, own, free, thick, true);
		} else if ((this.costume === "batter" && !this.gripped) || (this.costume === "keeper" && this.afoot)) {
			// With the bat in both hands, `Padding` has seen to it. A keeper throwing underarm swings past their own pad.
			this.pads ??= Shape.pads();
			shape.readPads(pose, this.pads);
			met = kit.arms.clear(pose, this.pads, free, thick, true);
		}
		let n = 0;
		if (!info.contactPoint)
			for (const other of this.near) {
				if (other === this || other.group.position.distanceToSquared(this.group.position) > 2.6) continue;
				const clasped = options.shake || other.options.shake;
				for (const s of other.solids) {
					if (s.part === "boot") continue;
					// Too far for a hand of this one to reach any of it.
					if (!s.within(v1.copy(this.group.position).setY(1.1 * this.stature), 1.3)) continue;
					if (s.part === "arm" && (clasped || other.order > this.order)) continue;
					if (around[n]?.part !== s.part) around[n] = new Solid(s.part);
					(around[n++] as Solid).copy(s).enter(this.group.position, this.heading, this.width, this.stature);
				}
			}
		if (n) {
			around.length = n;
			met = Math.max(met, kit.arms.clear(pose, around, free, thick));
			// Not into themselves for it.
			if (met > 1e-3 && !this.gripped) {
				this.solid ??= Shape.solids();
				shape.read(pose, this.solid);
				const own = this.solid.filter((s) => s.part === "trunk" || s.part === "leg");
				if (thick) {
					this.pads ??= Shape.pads();
					shape.readPads(pose, this.pads);
					own.push(...this.pads);
				}
				kit.arms.clear(pose, own, free, thick, true);
			}
		}
		const { snap } = this;
		this.snap = false;
		if (met < 1e-3 && !this.dodged) return;
		// Out of the way and back without a jerk, however suddenly the two met.
		this.dodged = false;
		for (const [i, b] of bones.entries()) {
			const [was, by] = [raw[i] as THREE.Quaternion, dodge[i] as THREE.Quaternion];
			q1.fromArray(pose.q, b * 4).multiply(q2.copy(was).invert());
			const gap = by.angleTo(q1);
			if (gap > 1e-4) by.slerp(q1, snap ? 1 : Math.min(1 - Math.exp(-18 * dt), (3.6 * dt) / gap));
			if (Math.abs(by.w) < 0.9999995) this.dodged = true;
			q1.copy(by)
				.multiply(was)
				.normalize()
				.toArray(pose.q, b * 4);
		}
	}

	/** The clip in play by itself, before anything else is done to it. */
	private readonly plain: Pose;
	/** Room between the player's arms and their own body. */
	private readonly tuck: Tuck;
	/** What `tuck` is to know `later` seconds from now, with the bottom hand so far on its way to the handle. */
	private moment(gripped: number, time: number, later = 0): Moment {
		const { contactPoint, events } = this.infoOf(this.clip);
		// A ball on its way into the hands has them, and so has one on the bat. A stroke is looked after by `Padding`, but
		// for the way into it.
		const met = contactPoint
			? smoothstep(0.03, 0.12, Math.abs(time - (events.contact as number))) *
				smoothstep(-0.12, 0, this.inertia.left - later)
			: 1;
		const held = met * (1 - this.taking);
		const shaken = 1 - (this.options.shake?.weight ?? 0);
		const settled = this.inertia.blends ? smoothstep(0, 0.3, later - this.inertia.left) : 1;
		return {
			free: [held, held * shaken],
			close: smoothstep(0.7, 1, gripped),
			lefty: this.lefty,
			stroke: !!contactPoint,
			swings: STRIDES.test(this.clip),
			settled,
		};
	}
	/** Look at the way into the clip that has just begun. */
	private foretell() {
		const { inertia, kit, lefty, clip } = this;
		const { duration, loop } = this.infoOf(clip);
		const gripping = this.gripping;
		this.tuck.foresee(inertia.left, (t, out, plain) => {
			const time = this.time + t * this.rate;
			this.sample(loop ? wrap(time, duration) : Math.min(time, duration), plain);
			out.copy(plain);
			inertia.at(out, t);
			const gripped = clamp(this.gripped + (gripping ? t : -t) / 0.3, 0, 1);
			const close = smoothstep(0, 1, gripped);
			if (close > 0) kit.arms.grip(out, lefty, 0, close);
			this.steady(plain);
			this.steady(out, smoothstep(0, 1, Math.min(1, this.tapped + t / TAKE_GUARD)), close);
			return this.moment(gripped, time, t);
		});
	}
	/** A batter who waits for the ball has the bat on the turf, and not where the clip has it. */
	private steady(p: Pose, weight = 1, close = 1) {
		const { tapping, clip } = this;
		if (tapping && clip === "bat_stance") this.kit.arms.tap(p, this.lefty, tapping.lift, tapping.dip, weight, close);
		return p;
	}

	/** Close enough in a huddle to put an arm round. */
	private besides(a: Actor) {
		return a.clip === this.clip && a.group.position.distanceTo(this.group.position) < 0.9;
	}
	private huddle(beside: [Actor, Actor], dt: number) {
		const { embrace, pose } = this;
		const ease = (from: number, to: number) => (embrace.fresh ? to : damp(from, to, 5, dt));
		embrace.on = ease(embrace.on, 1);
		for (const side of [0, 1] as const) {
			const other = beside[side];
			const to = this.besides(other) ? 1 : 0;
			embrace.held[side] = embrace.fresh ? to : clamp(embrace.held[side] + Math.sign(to - 0.5) * (dt / 0.8), 0, 1);
			const held = smoothstep(0, 1, embrace.held[side]);
			// Down at their side, and from there round the other's back.
			const sign = side ? -1 : 1;
			const { bone, at, into, along, elbow } = EMBRACE[side] as (typeof EMBRACE)[number];
			const back = other.bones[other.at[bone] as number] as THREE.Bone;
			back.updateWorldMatrix(true, false);
			const turned = (v: THREE.Vector3) => v.transformDirection(back.matrixWorld).applyAxisAngle(UP, -this.heading);
			this.toClip(back.localToWorld(laid.at.copy(at)));
			turned(laid.into.copy(into));
			turned(laid.along.copy(along));
			laid.elbow.copy(elbow);
			// Out behind the two of them, over their back, and down on to it.
			const [a, b, c] = [(1 - held) ** 3, 3 * held * (1 - held) ** 2, 3 * held * held * (1 - held)];
			v1.copy(WAITING.at).setX(WAITING.at.x * sign);
			v2.copy(BEHIND).setX(BEHIND.x * sign);
			v3.copy(laid.at).addScaledVector(laid.into, -0.3);
			laid.at
				.multiplyScalar(held ** 3)
				.addScaledVector(v1, a)
				.addScaledVector(v2, b)
				.addScaledVector(v3, c);
			for (const k of ["into", "along", "elbow"] as const) {
				v1.copy(WAITING[k]);
				v1.x *= sign;
				laid[k].lerpVectors(v1, laid[k], held);
			}
			this.kit.arms.lay(pose, side, laid, embrace.on);
		}
		embrace.fresh = false;
		this.inertia.remember(pose);
	}

	/** How far each joint of the fingers has closed on the ball. */
	private readonly bends = new Float32Array(30);
	/** Room between a batter's gloves, bat and pads. */
	private readonly padding?: Padding;
	/** How deep in the hand a ball lies, for `Arms.seat`. */
	private seat = 0;
	/** How much of the hands a ball on its way into them has. */
	private taking = 0;
	/** How far the bottom hand has come to the handle of the bat, from 0 to 1. */
	private gripped = 0;
	/** The bat knocked on the turf as they wait for the ball, and how much of that there is in the pose, from 0 to 1. */
	private readonly tapping?: Tapping;
	private tapped = 0;
	/** The toe of the bat has just come down on the turf, this hard from 0 to 1. */
	onTap?: (hard: number) => void;
	/** `seconds` until the bat comes up for the ball. The last tap is just before that. */
	awaits(seconds: number) {
		if (this.tapping) this.tapping.due = seconds;
	}
	/** Hold the bat on the turf, or let it go. After `Arms.grip`. */
	private tap(dt: number, close: number) {
		const { tapping } = this;
		if (!tapping || this.clip !== "bat_stance") return;
		if (this.snap) tapping.settle();
		else if (!this.tapped) tapping.settle(TAKE_GUARD);
		this.tapped = this.snap ? 1 : Math.min(1, this.tapped + dt / TAKE_GUARD);
		tapping.step(dt, Math.hypot(this.velocity.x, this.velocity.z) > 0.15);
		this.kit.arms.tap(this.pose, this.lefty, tapping.lift, tapping.dip, smoothstep(0, 1, this.tapped), close);
		this.inertia.remember(this.pose);
		if (tapping.struck) this.onTap?.(tapping.struck);
	}
	/** Whether the clip has both hands on the bat. */
	private get gripping() {
		return (
			this.costume === "batter" &&
			(!!this.infoOf(this.clip).contactPoint || /^(bat_idle|bat_stance|bat_trigger|bat_bowled)$/.test(this.clip))
		);
	}
	private contacts(dt: number) {
		this.taking = 0;
		// Into the palm as it is caught, and out to the fingers again to be thrown.
		const caught = this.options.receive;
		const since = caught ? this.time - caught.grab : -1;
		const deep = since > -0.3 && !/^(gather|pickup|drop|rope)_/.test(this.clip) ? 1 : 0;
		this.seat = damp(this.seat, deep, 12, dt);
		this.kit.arms.seat = this.seat;
		this.kit.arms.seated(this.socketBall.position);
		const { kit, pose, time, options, lefty } = this;
		const info = this.infoOf(this.clip);
		const { gripping } = this;
		// It comes off the bat and goes back to it in the time an arm takes. Nothing has to be reached after a cut.
		this.gripped = this.snap ? +gripping : clamp(this.gripped + (gripping ? dt : -dt) / 0.3, 0, 1);
		const close = smoothstep(0, 1, this.gripped);
		if (!gripping && close > 0) kit.arms.grip(pose, lefty, 0, close);
		if (gripping) {
			const lift = this.reachBall(pose, time, !!this.drawn && this.afoot);
			kit.arms.grip(pose, lefty, lift, close);
			this.tap(dt, close);
			// The bat stays with the ball while they meet, and the elbows and the head do what they can.
			if (info.contactPoint) kit.arms.clearHelmet(pose, smoothstep(0.02, 0.1, Math.abs(time - info.events.contact)));
			else if (this.clip === "bat_bowled") kit.arms.clearHelmet(pose, 1);
			// Whatever comes next, such as a run, starts from there.
			if (close === 1 && this.padding?.apply(pose, time, lefty, dt, this.snap)) this.inertia.remember(pose);
		} else if (this.costume === "batter" && /^bat_(rehearse|stretch)$/.test(this.clip)) kit.arms.clearHelmet(pose, 1);
		const chase = this.reachAfter(dt);
		const take = options.receive;
		if (!take) {
			if (chase > 0) {
				this.taking = chase;
				kit.arms.receive(pose, lefty, this.escaped(v1), chase, true, 0.042);
				this.inertia.remember(pose);
			}
			return;
		}
		const t = time - take.grab;
		const weight = smoothstep(-0.21, 0, t) * (1 - smoothstep(0, 0.15, t));
		const point = this.toClip(v1.copy(take.point));
		const height = (info.grabPoint ?? info.touchPoint)?.[1] ?? point.y;
		const overhead = /^(catch|gather)_high/.test(this.clip);
		if (overhead || /^(catch_leap|catch_leap_back|rope_parry)$/.test(this.clip)) {
			// A high chance needs a jump. Use a ballistic arc centred on the catch.
			const jump = clamp(point.y - height - 0.12, 0, 0.69);
			const edge = Math.abs(t) - Math.sqrt(jump / 4.905);
			if (overhead && jump > 0 && edge > 0 && edge < 0.2) {
				const cushion = Math.sin((Math.PI * edge) / 0.2) * Math.min(0.095, jump * 0.4);
				kit.legs.stretch(pose, 1, cushion);
			}
			pose.hips[1] += Math.max(0, jump - 4.905 * t * t);
		}
		if (overhead && point.y < height) {
			kit.legs.stretch(pose, 1, Math.min(0.18, (height - point.y) * 0.55) * weight);
		}
		const both = !ONE_HAND.test(this.clip);
		// Curl the ball up off the grass as the hand closes.
		const floor = (0.042 + (chase > 0 ? 0 : 0.12 * smoothstep(0, 0.3, t))) / this.stature;
		if (LYING.test(this.clip)) {
			// In full flight the hands carry the ball on with them, rather than stop where they met it.
			if (t < 0) this.carried = undefined;
			else {
				kit.arms.pocket(pose, v2);
				this.carried ??= point.clone().sub(v2);
				point.copy(v2).add(this.carried);
			}
		}
		if (chase > 0) point.lerp(this.escaped(v2), chase / (chase + weight));
		const hold =
			LYING.test(this.clip) || /^gather_(dive|save)_/.test(this.clip)
				? smoothstep(-0.14, 0, t) * (1 - smoothstep(0.48, 0.75, t))
				: 0;
		this.taking = Math.max(weight, chase);
		kit.arms.receive(pose, lefty, point, this.taking, both, floor, hold);
		this.inertia.remember(pose);
	}

	/** Go down or up for a ball at another height than the clip was drawn for. Returns how far the hands still have to go up. */
	private reachBall(pose: Pose, time: number, planted: boolean) {
		const { stroke } = this.options;
		const info = this.infoOf(this.clip);
		if (!stroke || !info.contactPoint) return 0;
		const cp = contactAt(info, this.blend, this.cpScratch);
		const t = time - (info.events.contact as number);
		const on = smoothstep(-0.28, 0, t) * (1 - smoothstep(0, 0.38, t));
		// Share any residual change of height beyond the 2D blend-space between knees and hands.
		const height = stroke.height / this.stature;
		const shift = clamp(height - cp[1], -Math.min(0.24, Math.max(0, cp[1] - 0.17)), 0.2) * on;
		const sink = Math.max(0, -shift * 0.55);
		const plant = v1
			.copy(stroke.step)
			.applyAxisAngle(UP, -this.heading)
			.multiplyScalar(-(1 - smoothstep(0.03, 0.48, t)) / this.width)
			.clampLength(0, 0.22);
		// Feet that stay where they came down need no help.
		this.kit.legs.stretch(pose, 1, sink, planted ? undefined : plant, this.lefty);
		return shift + sink;
	}
	/** Look through the stroke that is just beginning for where the gloves or the bat would go into the pads. */
	private foresee(from: number) {
		const { padding, kit, lefty, clip } = this;
		const { contactPoint, duration, events } = this.infoOf(clip);
		if (!padding) return;
		padding.forget();
		if (!contactPoint) return;
		padding.prepare(from, duration, events.contact as number, lefty, (t, out) => {
			this.sample(t, out);
			this.character(out, clip, t);
			const lift = this.reachBall(out, t, true);
			kit.arms.grip(out, lefty, lift);
		});
	}

	/** A world position in the clip's own space, undoing the player's size. */
	private toClip(p: THREE.Vector3) {
		p.sub(this.group.position).applyAxisAngle(UP, -this.heading);
		return p.set(p.x / this.width, p.y / this.stature, p.z / this.width);
	}
	/** Where the hands go for the ball that got away. Down and out in front of a dropped one, clear of the head, even if it
	 * has looped up or gone over a shoulder. */
	private escaped(to: THREE.Vector3) {
		const { at, t } = this.snatch as { at: THREE.Vector3; t: number };
		this.toClip(to.copy(at));
		if (this.clip === "drop_catch") {
			to.z = Math.max(to.z, 0.5);
			to.y = Math.min(to.y, 1.85 - 3 * t);
		}
		return to;
	}
	/** Follow the ball that got away, and say how strongly the hands still want it. */
	private reachAfter(dt: number) {
		const s = this.snatch;
		if (!s) return 0;
		s.t += dt;
		s.at.lerp(s.ball, 1 - Math.exp(-13 * dt));
		if (s.t < s.seconds) return 1 - smoothstep(0.35, 1, s.t / s.seconds);
		this.snatch = undefined;
		return 0;
	}

	/** How far `sidle` has taken them since the last frame, as steps. The last creep on to their spot is not worth one. */
	private crabwise(dt: number) {
		const { crab } = this;
		if (!dt) return;
		const { by } = crab;
		crab.by = 0;
		crab.moving = Math.abs(by) > 0.05 * dt;
		if (!crab.moving) return;
		// These steps start from where the clip has the feet, which is not always where they stand.
		if (!crab.phase && this.feet.follows) this.inertia.again(0.16);
		const way = by * Math.cos(this.heading) > 0 ? 1 : -1;
		// Turning back, the foot that was about to close up opens out again.
		if (way !== crab.way) crab.phase = (1 - crab.phase) % 1;
		crab.way = way;
		crab.phase = (crab.phase + Math.abs(by) / CRAB) % 1;
	}

	private sidestep(dt: number) {
		const { crab } = this;
		if (!crab.phase) return;
		if (this.clip !== "ump_idle") {
			crab.phase = 0;
			return;
		}
		// Standing still again, they finish the step they were on.
		if (!crab.moving) crab.phase = crab.phase < 0.5 ? Math.max(0, crab.phase - dt * 3) : (crab.phase + dt * 3) % 1;
		if (!crab.moving && crab.phase < dt * 3) crab.phase = 0;
		this.kit.legs.sidle(this.pose, crab.phase, crab.way, CRAB / this.width);
		// Whatever comes next, half-way across, starts from where the feet are.
		this.inertia.rememberOnly(this.pose, this.kit.legs.bones);
	}

	/** Lift the shoulder girdle with the arms. The source signals leave the
	 * clavicles dropped and tip the chest back to clear the upper arms.
	 * Keep the signal direction and the eyeline when adjusting the spine. */
	private signalPosture() {
		const { q } = this.pose;
		const { hips, spine, spine2, chest, neck } = this.at;
		const trunk = () =>
			q1
				.fromArray(q, hips * 4)
				.multiply(q2.fromArray(q, spine * 4))
				.multiply(q2.fromArray(q, spine2 * 4))
				.multiply(q2.fromArray(q, chest * 4));
		headInChest.copy(trunk());
		const lean = -v1.copy(UP).applyQuaternion(headInChest).z;
		const straighten = 0.41 * smoothstep(0.09, 0.56, lean);
		turn(q, spine, X, straighten * 0.7);
		turn(q, spine2, X, straighten * 0.3);
		headInChest.premultiply(trunk().invert());
		for (const b of [neck, this.at.clavicle_L, this.at.clavicle_R])
			q1.fromArray(q, 4 * b)
				.premultiply(headInChest)
				.toArray(q, 4 * b);
		for (const side of ["L", "R"]) {
			const clav = this.at[`clavicle_${side}`],
				arm = this.at[`upperarm_${side}`];
			q1.fromArray(q, 4 * clav).multiply(q2.fromArray(q, 4 * arm));
			const height = v1.copy(this.axes[`arm${side}`]).applyQuaternion(q1).y;
			const open = smoothstep(-0.65, -0.11, height);
			const up = smoothstep(0, 0.87, height);
			const delta = v1.copy(this.kit.rig.rest[arm]).applyQuaternion(q2.fromArray(q, 4 * clav));
			const raise = open * clamp(0.04 + up * 0.25 - Math.atan2(delta.y, Math.abs(delta.x)), -0.18, 0.62);
			pre(q, clav, Z, side === "L" ? raise : -raise);
			q1.premultiply(q2.fromArray(q, 4 * clav).invert()).toArray(q, 4 * arm);
		}
	}

	/** Lean into a change of pace or direction. */
	private balance(dt: number) {
		if (dt <= 0) return;
		const p = this.group.position;
		v1.copy(p).sub(this.was).divideScalar(dt);
		this.was.copy(p);
		// A cut or a reset, not a run.
		if (v1.lengthSq() > 150) v1.copy(this.velocity);
		v2.copy(v1).sub(this.velocity).divideScalar(dt).clampLength(0, 14);
		this.velocity.lerp(v1, 1 - Math.exp(-12 * dt));
		const on = STRIDES.test(this.clip) ? 0.016 : 0;
		v2.multiplyScalar(on).applyAxisAngle(UP, -this.heading);
		this.lean.lerp(v2, 1 - Math.exp(-6 * dt));
		const spine = this.at.spine as number;
		const { q } = this.pose;
		this.tilt = damp(this.tilt, (this.options.lean ?? 0) * (this.lefty ? -1 : 1), 6, dt);
		const side = this.lean.x + this.tilt;
		if (Math.abs(side) + Math.abs(this.lean.z) < 1e-4) return;
		// Lean above the pelvis so the planted leg stays fixed. Convert from
		// the facing direction into the moving hips' local frame.
		v2.set(this.lean.z, 0, -side).applyQuaternion(q1.fromArray(q, this.kit.rig.hips * 4).invert());
		const angle = v2.length();
		pre(q, spine, v2.normalize(), angle);
	}

	/** The shoulders go into a turn ahead of the hips, and wait for them at the end of it. */
	private leadRound(dt: number) {
		const to = LOOSE.test(this.clip) ? clamp(this.spin * 0.085, -0.34, 0.34) : 0;
		this.twist = damp(this.twist, to, 11, dt);
		if (Math.abs(this.twist) < 1e-3) return;
		for (const b of ["spine", "spine2", "chest"]) turn(this.pose.q, this.at[b] as number, UP, this.twist / 3);
	}

	/** Neck, head and eyes share the work of following the ball. */
	private gaze(dt: number) {
		const { at, look } = this;
		const { q } = this.pose;
		let yaw = 0;
		let pitch = 0;
		let far = true;
		const watch = this.options.focus ?? this.watch;
		if (
			watch &&
			(this.costume !== "umpire" || this.clip === "ump_idle" || this.options.focus) &&
			!/hands_on_head|disappoint|bat_dejected|bat_frustrated|bat_century|huddle|slide|dive|keep_take_|celebrate_|bat_(roar|leap|pump|spread|drop|sword|listen|gloves|helmet|look|rehearse|run_in|turn)|high_five|handshake|hug|back_pat|kneel|point_send|fist_small|keep_rise|lie_|clap|catch_(leap|scoop|prone|slip|roll)|bowl_wipe|bat_(stretch|twist)|field_(shoulder|crouch)|talk/.test(
				this.clip,
			)
		) {
			// Where the clip itself is pointing the head, in the actor's space.
			q1.set(0, 0, 0, 1);
			for (const b of ["hips", "spine", "spine2", "chest", "neck", "head"])
				q1.multiply(q2.fromArray(q, (at[b] as number) * 4));
			const e = this.head.matrixWorld.elements;
			v1.set(watch.x - (e[12] as number), watch.y - (e[13] as number) - 0.05, watch.z - (e[14] as number));
			v1.applyAxisAngle(UP, -this.heading).applyQuaternion(q1.invert());
			yaw = Math.atan2(v1.x, v1.z);
			pitch = Math.atan2(-v1.y, Math.hypot(v1.x, v1.z));
			far = Math.abs(yaw) > 1.75 || v1.lengthSq() < 0.09;
		}
		if (this.costume === "umpire" && !this.options.focus && dt > 0) {
			const live = !!watch && this.lastWatch.distanceTo(watch) > 1.5 * dt;
			if (watch) this.lastWatch.copy(watch);
			this.interest = live ? 1 : Math.max(0, this.interest - dt / 1.2);
			const share = smoothstep(0, 1, this.interest);
			yaw *= share;
			pitch *= share;
		}
		const k = 1 - Math.exp(-7 * dt);
		// With nothing in sight to look at, they look where they are turning.
		const ahead = LOOSE.test(this.clip) ? clamp(this.spin * 0.2, -0.8, 0.8) : 0;
		look.yaw += ((far ? ahead : clamp(yaw, -1.05, 1.05)) - look.yaw) * k;
		look.pitch += ((far ? 0 : clamp(pitch, -0.6, 0.55)) - look.pitch) * k;
		// The neck leans into a crouch while the eyes stay level. Turning
		// about both local up axes would roll the face as the ball passes.
		// Move the neck first, then solve the skull for the combined turn
		// in the same frame in which we measured the target.
		const neck = at.neck as number;
		const head = at.head as number;
		headInChest.fromArray(q, neck * 4).multiply(q1.fromArray(q, head * 4));
		turn(q, neck, UP, look.yaw * 0.38);
		turn(q, neck, X, look.pitch * 0.38);
		q1.fromArray(q, neck * 4)
			.invert()
			.multiply(headInChest)
			.toArray(q, head * 4);
		turn(q, head, UP, look.yaw * 0.82);
		turn(q, head, X, look.pitch * 0.82);
		const e = 1 - Math.exp(-28 * dt);
		// Subtle natural eye micro-saccades in idle/stance/close-up moments so gazes never feel frozen.
		let sacYaw = 0;
		let sacPitch = 0;
		if (dt > 0 && /^(bat_stance|bat_idle|ready|ready_2|idle|ump_idle|keep_crouch)/.test(this.clip)) {
			if (this.life >= this.saccadeAt) {
				const h1 = Math.sin(this.life * 12.9898 + this.seed * 0.13) * 43758.5453;
				const h2 = Math.sin(this.life * 78.233 + this.seed * 0.37) * 43758.5453;
				const r1 = h1 - Math.floor(h1);
				const r2 = h2 - Math.floor(h2);
				this.saccadeAt = this.life + 0.85 + r1 * 1.65;
				this.saccadeYaw = (r1 - 0.5) * 0.08;
				this.saccadePitch = (r2 - 0.5) * 0.045;
			}
			sacYaw = this.saccadeYaw;
			sacPitch = this.saccadePitch;
		}
		look.eyeYaw += ((far ? sacYaw : clamp(yaw - look.yaw * 0.82 + sacYaw * 0.45, -0.42, 0.42)) - look.eyeYaw) * e;
		look.eyePitch +=
			((far ? sacPitch : clamp(pitch - look.pitch * 0.82 + sacPitch * 0.45, -0.3, 0.3)) - look.eyePitch) * e;
		q1.setFromAxisAngle(UP, look.eyeYaw).multiply(q2.setFromAxisAngle(X, look.eyePitch));
		q1.toArray(q, (at.eye_L as number) * 4);
		q1.toArray(q, (at.eye_R as number) * 4);
	}

	private flutter(f: Flap, dt: number) {
		const parent = (this.bones[f.parent] as THREE.Bone).matrixWorld;
		const rest = this.kit.rig.rest[f.bone] as THREE.Vector3;
		const now = v1.copy(rest).applyMatrix4(parent);
		const v = v2.copy(now).sub(f.at).divideScalar(dt);
		f.at.copy(now);
		if (v.lengthSq() > 900) {
			f.speed.set(0, 0, 0);
			return;
		}
		// Air resistance, the jerk of the limb, and gravity where the limb is off the vertical.
		v3.copy(v).sub(f.speed).divideScalar(dt).multiplyScalar(-0.004);
		f.speed.copy(v);
		v3.addScaledVector(v, -0.035 * f.drag).add(DOWN);
		m3.copy(parent).invert();
		const pull = Math.min(1.6, v3.length());
		v3.transformDirection(m3).multiplyScalar(pull);
		v3.addScaledVector(f.dir, -v3.dot(f.dir));
		const target = v3.multiplyScalar(0.3).clampLength(0, f.limit);
		// A 3.4 Hz spring, a little underdamped.
		f.v.addScaledVector(target.sub(f.x), 456 * dt).multiplyScalar(Math.exp(-15 * dt));
		f.x.addScaledVector(f.v, dt).clampLength(0, f.limit);
		const a = f.x.length();
		if (a < 1e-4) return;
		v3.crossVectors(f.dir, f.x).normalize();
		setTurn(this.pose.q, f.bone, v3, a);
	}

	/** Blinks, concentration blink suppression, fatigue breathing, and micro-expressions to match the moment. */
	private express(dt: number) {
		const meshes = (this.parts.details[0] as Detail).face;
		if (!meshes[0]?.visible && !meshes.at(-1)?.visible) return;
		const { mood, clip } = this;
		const fatigue = this.sweat;
		this.flinchLevel = Math.max(0, this.flinchLevel - dt * 1.8);
		const strain =
			/^(appeal|bowl_(fast|sling|medium|spin|offspin|legspin)|drive|cut|pull|hook|loft|slog|sweep|dive|keep_(take|leg)_|catch_(leap|scoop|prone|slip|roll)|rope_|throw|gather|slide|sprint|scoop|ramp|reverse|switch|bat_(run|slide|turn))/;
		const focused =
			clip === "bowl_stare" || BOWLS.test(clip) || /^(bat_stance|bat_trigger|bowl_run|keep_crouch)$/.test(clip);
		const breathMouth = fatigue > 0.3 ? (0.04 + 0.08 * Math.max(0, Math.sin(this.life * 3.0))) * fatigue : 0;
		const want = {
			smile:
				/celebrate_(run|fist|jump|wave|v|lift)|high_five|handshake|hug|back_pat|fist_small|keep_rise|lie_|bat_(fifty|leap|punch|sword|century)|clap|idle_3|huddle/.test(
					clip,
				)
					? 0.85
					: 0,
			jawOpen: /celebrate_(roar|palms|double)|kneel_roar|point_send|bat_(roar|pump|spread)/.test(clip)
				? 1
				: /appeal|celebrate|bat_leap/.test(clip)
					? 0.75
					: /sprint|bat_run|bowl_follow/.test(clip)
						? 0.22 + fatigue * 0.14
						: Math.max(0.02 + breathMouth, this.flinchLevel * 0.28),
			effort: clamp(
				(strain.test(clip) || /celebrate_(roar|palms|double)|kneel_roar|bat_(roar|pump|spread)/.test(clip)
					? 0.7
					: /disappoint|bat_bowled|bat_frustrated|hands_on_head|^drop/.test(clip)
						? 0.55
						: focused
							? 0.22
							: 0) +
					this.flinchLevel * 0.65,
				0,
				1,
			),
		};
		if (clip === "celebrate_hush") want.jawOpen = 1 - smoothstep(0.28, 0.56, this.time);
		if (clip === "celebrate_wave" || clip === "celebrate_raise") want.jawOpen = 0.12;
		if (/^appeal|(celebrate|bat)_roar|celebrate_(palms|double)|bat_spread/.test(clip)) {
			const call = smoothstep(0, 0.32, this.time) * (1 - smoothstep(1.75, 2.85, this.time));
			want.jawOpen *= call;
			want.effort *= call;
		}
		const k = 1 - Math.exp(-9 * dt);
		for (const n of ["smile", "jawOpen", "effort"] as const) mood[n] += (want[n] - mood[n]) * k;
		// Suppress mid-focus blinks while tracking a delivery, then let a natural blink follow.
		if (focused && this.life > this.blinkAt - 0.1) this.blinkAt = this.life + 0.45;
		if (this.life > this.blinkAt + 0.16) this.blinkAt = this.life + 1.6 + ((this.life * 7.13) % 1) * 3.6;
		const rawBlink = clamp(1 - Math.abs(this.life - this.blinkAt - 0.08) / 0.08, 0, 1);
		mood.blink = Math.max(rawBlink, this.flinchLevel * 0.45);
		this.wearFace();
	}
	private wearFace() {
		for (const m of (this.parts.details[0] as Detail).face)
			FACE.forEach((n, i) => {
				(m.morphTargetInfluences as number[])[i] = this.mood[n];
			});
	}

	/** Swap mesh detail by apparent size and skip anything off screen. */
	cull(camera: THREE.PerspectiveCamera, frustum: THREE.Frustum, quality: Quality) {
		const c = v1.set(this.group.position.x, 1, this.group.position.z);
		// Just out of shot, a player's shadow can still fall across the picture.
		this.group.visible = !this.hidden && frustum.intersectsSphere(SPHERE.set(c, 7));
		if (!this.group.visible) return;
		const seen = frustum.intersectsSphere(SPHERE.set(c, 1.9));
		const size = (1.8 / (camera.position.distanceTo(c) * Math.tan((camera.fov * Math.PI) / 360) * 2)) * quality.lodBias;
		const level = size > 0.36 ? 0 : size > 0.13 ? 1 : 2;
		this.parts.details.forEach((d, i) => {
			const on = seen && i === level;
			for (const m of d.always) m.visible = on;
			for (const m of d.hat) m.visible = on && !this.bare;
			for (const m of d.bare) m.visible = on && this.bare;
		});
		for (const s of this.parts.shadows) s.mesh.visible = s.far === (level === 2) && s.hat !== this.bare;
		this.muscles.apply(this.flesh, this.bones);
		if (this.bat) this.bat.visible = seen;
		// On the grass, even under somebody who is not.
		this.blob.position.y = 0.012 - this.group.position.y;
	}

	/** Everything about them has been drawn. */
	prepared() {
		this.raw = [];
	}
	/**
	 * A shape goes to the graphics card when it is first drawn. Someone who comes out during a match has some fifty, and
	 * all at once they hold up the picture. So while they are out of shot or hidden, have one drawn with each frame, far
	 * below the ground. Call it after `cull`, and what it returns once the frame is drawn.
	 */
	prepare(): (() => void) | undefined {
		const { group } = this;
		if (group.visible) return;
		const piece = this.raw.pop();
		if (!piece) return;
		const { details, shadows } = this.parts;
		for (const d of details) for (const m of [...d.always, ...d.hat, ...d.bare]) m.visible = false;
		for (const s of shadows) s.mesh.visible = false;
		const { frustumCulled } = piece;
		group.visible = piece.visible = true;
		piece.frustumCulled = false;
		const { y } = group.position;
		group.position.y = -1000;
		return () => {
			group.visible = piece.visible = false;
			piece.frustumCulled = frustumCulled;
			group.position.y = y;
			// The hands and the loose cloth go by where the bones were last.
			group.updateMatrixWorld(true);
		};
	}

	/** Smear the bat for as long as the shutter is open. Call after posing, with the viewer's own time step. */
	expose(dt: number) {
		if (this.group.visible) this.batBlur?.update(dt);
	}

	/** Everything a replay needs to redraw this moment. */
	get poseSize() {
		return 20 + this.bones.length * 4 + this.muscles.state.length;
	}
	savePose(f: Float32Array, i: number) {
		this.group.position.toArray(f, i);
		f[i + 3] = this.group.rotation.y;
		(this.bones[0] as THREE.Bone).position.toArray(f, i + 4);
		this.socketBat.position.toArray(f, i + 7);
		this.socketBat.quaternion.toArray(f, i + 10);
		this.kit.rig.clavicles.forEach((b, j) => {
			(this.bones[b] as THREE.Bone).position.toArray(f, i + 14 + j * 3);
		});
		for (let b = 0; b < this.bones.length; b++) (this.bones[b] as THREE.Bone).quaternion.toArray(f, i + 20 + b * 4);
		f.set(this.muscles.state, i + 20 + this.bones.length * 4);
	}
	/** How far off each number in a saved pose may be before anyone could tell, even right up close. */
	poseSlack(f: Float32Array, i: number) {
		const bones = i + 20 + this.bones.length * 4;
		// Metres, then turns: a turn this far off moves a hand at arm's length by half a millimetre.
		f.fill(0.0007, i, i + 20);
		f.fill(TURN, i + 20, bones);
		f[i + 3] = TURN;
		f.fill(TURN, i + 10, i + 14);
		// Fingers and cloth have nothing hanging from them to carry the error further out.
		this.kit.rig.names.forEach((n, b) => {
			if (!CARRIES.test(n)) f.fill(TURN * 4, i + 20 + b * 4, i + 24 + b * 4);
		});
		f.fill(0.004, bones, i + this.poseSize);
	}
	/** What a pose leaves out: hat, dirt and sweat. */
	get worn() {
		return { bare: this.bare, dirt: this.dirt, sweat: this.sweat };
	}
	set worn({ bare, dirt, sweat }) {
		this.bare = bare;
		this.wear.dirt.value = dirt;
		this.wear.sweat.value = sweat;
	}
	get hasBat() {
		return this.bat !== undefined;
	}
	/** Redraw a moment `k` of the way between two saved frames. */
	loadPose(a: Float32Array, b: Float32Array, i: number, k: number) {
		const L = (j: number) => (a[i + j] as number) + ((b[i + j] as number) - (a[i + j] as number)) * k;
		this.group.position.set(L(0), L(1), L(2));
		const d = (b[i + 3] as number) - (a[i + 3] as number);
		this.group.rotation.y = (a[i + 3] as number) + Math.atan2(Math.sin(d), Math.cos(d)) * k;
		(this.bones[0] as THREE.Bone).position.set(L(4), L(5), L(6));
		this.socketBat.position.set(L(7), L(8), L(9));
		this.socketBat.quaternion.fromArray(a, i + 10).slerp(q1.fromArray(b, i + 10), k);
		this.kit.rig.clavicles.forEach((bone, j) => {
			const at = 14 + j * 3;
			(this.bones[bone] as THREE.Bone).position.set(L(at), L(at + 1), L(at + 2));
		});
		for (let n = 0; n < this.bones.length; n++)
			(this.bones[n] as THREE.Bone).quaternion.fromArray(a, i + 20 + n * 4).slerp(q1.fromArray(b, i + 20 + n * 4), k);
		const { state } = this.muscles;
		for (let n = 0; n < state.length; n++) state[n] = L(20 + this.bones.length * 4 + n);
	}

	handPosition(out = V()) {
		if (!this.lefty) return this.socketBall.getWorldPosition(out);
		return (this.bones[this.at.hand_L as number] as THREE.Object3D).localToWorld(
			out.copy(this.socketBall.position).setX(-this.socketBall.position.x),
		);
	}
	/** The body as a few capsules, for a loose ball to bounce off. */
	limbs(): Limb[] {
		const at = (n: string) => (this.bones[this.at[n] as number] as THREE.Object3D).getWorldPosition(V());
		const pad = this.costume === "batter" || this.costume === "keeper" ? 0.1 : 0.065;
		return [
			{ a: at("hips"), b: at("neck"), r: 0.16 },
			...["L", "R"].flatMap((s) => [
				{ a: at(`thigh_${s}`), b: at(`shin_${s}`), r: 0.085 },
				{ a: at(`shin_${s}`), b: at(`foot_${s}`), r: pad },
			]),
		];
	}
	/** Z of the boot nearest the stumps at `end`, for a line decision: all of it, or the toe that stays down. */
	backFoot(end: 1 | -1, toe = false) {
		const z = (toe ? ["toe_L", "toe_R"] : ["foot_L", "toe_L", "foot_R", "toe_R"]).map(
			(n) => (this.bones[this.at[n] as number] as THREE.Object3D).getWorldPosition(v1).z * end,
		);
		return Math.max(...z) * end;
	}
	headPosition(out = V()) {
		return this.head.localToWorld(out.set(0, 0.07, 0.03));
	}
	/** Where a point is against the bat: metres across the blade from its middle, down from the top of the handle, and off its face. */
	atBat(p: THREE.Vector3) {
		this.group.updateWorldMatrix(true, true);
		const { x, y, z } = this.socketBat.worldToLocal(V().copy(p));
		return { across: x, down: y, off: z };
	}
	/** Turn a direction across, down and off the bat into one in the world. */
	fromBat(v: THREE.Vector3) {
		return v.transformDirection(this.socketBat.matrixWorld);
	}
	batTip(out = V()) {
		return this.socketBat.localToWorld(out.set(0, 0.62, 0));
	}
	get position(): Vec3 {
		return this.group.position;
	}

	dispose() {
		this.group.removeFromParent();
		this.batBlur?.dispose();
		this.group.traverse((o) => (o as THREE.SkinnedMesh).skeleton?.dispose());
		for (const o of this.parts.own) o.dispose();
	}
}

let made = 0;
const raw = Array.from({ length: 6 }, () => new THREE.Quaternion());
const wrap = (t: number, by: number) => ((t % by) + by) % by;
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const SPHERE = new THREE.Sphere();
const TURN = 1 / 2700;
/** Bones with others hanging from them, or a whole limb to show it when they are off. */
const CARRIES = /^(hips|spine|chest|neck|head|thigh|shin|foot|clavicle|upperarm|forearm|hand)/;
/** Splitting a signed twist in half directly gives opposite skin rotations
 * at +π and -π. Fade the helper through neutral at that ambiguous pose. */
function sharedTwist(q: Float32Array, bone: number, axis: THREE.Vector3) {
	const i = bone * 4;
	const along = q[i] * axis.x + q[i + 1] * axis.y + q[i + 2] * axis.z;
	const w = q[i + 3];
	// Also avoid extracting twist when a swing points back along its rest axis.
	const strength = smoothstep(0, 0.35, along * along + w * w);
	const angle = twistAbout(q, i, axis);
	return angle * 0.5 * strength * (1 - smoothstep(Math.PI / 2, Math.PI, Math.abs(angle)));
}

/** q = q * turn(axis, a): about the bone's own axes. */
function turn(q: Float32Array, bone: number, axis: THREE.Vector3, a: number) {
	q1.fromArray(q, bone * 4)
		.multiply(q2.setFromAxisAngle(axis, a))
		.toArray(q, bone * 4);
}
/** q = turn(axis, a) * q: about the parent's axes. */
function pre(q: Float32Array, bone: number, axis: THREE.Vector3, a: number) {
	const s = Math.sin(a / 2);
	rotateBy(q, bone * 4, axis.x * s, axis.y * s, axis.z * s, Math.cos(a / 2));
}
function setTurn(q: Float32Array, bone: number, axis: THREE.Vector3, a: number) {
	q2.setFromAxisAngle(axis, a).toArray(q, bone * 4);
}

export const teamName = (id: TeamId) => TEAMS[id].name;
