import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { clamp, type Vec3 } from "../core/math.ts";
import { type Player, TEAMS, type TeamId } from "../data/teams.ts";
import type { Loader } from "./assets.ts";
import type { Quality } from "./quality.ts";
import { canvas, canvasTexture } from "./textures.ts";

export interface ClipInfo {
	duration: number;
	loop: boolean;
	events: Record<string, number>;
	speed?: number;
	contactPoint?: [number, number, number];
	releasePoint?: [number, number, number];
	grabPoint?: [number, number, number];
	rootMotion: [number, number, number, number][];
}
export type Costume = "batter" | "fielder" | "keeper" | "umpire";

const GEAR: Record<Costume, string[]> = {
	batter: ["Helmet", "Pad_L", "Pad_R", "Glove_L", "Glove_R"],
	fielder: ["Cap"],
	keeper: ["Cap", "KeeperGlove_L", "KeeperGlove_R", "KeeperPad_L", "KeeperPad_R"],
	umpire: ["Umpire_Hat"],
};
const COMMON = ["Body", "Kit_Shirt", "Kit_Trousers", "Shoes"];

/** Travel of the body at time t, interpolated from the exported table. */
export function rootAt(c: ClipInfo, t: number, out = new THREE.Vector3()): THREE.Vector3 {
	const rm = c.rootMotion;
	if (rm.length < 2) return out.set(0, 0, 0);
	const step = (rm[1] as number[])[0] as number;
	const f = clamp(t / step, 0, rm.length - 1);
	const i = Math.min(Math.floor(f), rm.length - 2);
	const a = rm[i] as [number, number, number, number];
	const b = rm[i + 1] as [number, number, number, number];
	const k = f - i;
	return out.set(a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k);
}

export class PlayerKit {
	readonly clips = new Map<string, THREE.AnimationClip>();
	readonly info: Record<string, ClipInfo>;
	readonly bat: THREE.Object3D;
	readonly ball: THREE.Object3D;
	private readonly source: THREE.Object3D;
	private readonly lod: THREE.Object3D;
	private readonly kits: Record<TeamId | "ump", { shirt: THREE.Texture; trousers: THREE.Texture }>;
	private readonly materials = new Map<string, THREE.Material>();
	private readonly shirtNormal: THREE.Texture;
	private readonly trouserNormal: THREE.Texture;
	private readonly blob: THREE.Texture;

	private constructor(p: {
		source: THREE.Object3D;
		lod: THREE.Object3D;
		clips: THREE.AnimationClip[];
		info: Record<string, ClipInfo>;
		bat: THREE.Object3D;
		ball: THREE.Object3D;
		textures: THREE.Texture[];
	}) {
		this.source = p.source;
		this.lod = p.lod;
		this.info = p.info;
		this.bat = p.bat;
		this.ball = p.ball;
		for (const c of p.clips) this.clips.set(c.name, c);
		const [is, it, ps, pt, us, ut, sn, tn] = p.textures as [
			THREE.Texture,
			THREE.Texture,
			THREE.Texture,
			THREE.Texture,
			THREE.Texture,
			THREE.Texture,
			THREE.Texture,
			THREE.Texture,
		]; // prettier-ignore
		this.kits = {
			ind: { shirt: is, trousers: it },
			pak: { shirt: ps, trousers: pt },
			ump: { shirt: us, trousers: ut },
		};
		this.shirtNormal = sn;
		this.trouserNormal = tn;
		for (const o of [this.bat, this.ball]) {
			o.traverse((m) => {
				m.castShadow = true;
			});
		}
		const [c, g] = canvas(128, 128);
		const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
		grd.addColorStop(0, "rgba(0,0,0,0.62)");
		grd.addColorStop(0.45, "rgba(0,0,0,0.3)");
		grd.addColorStop(1, "rgba(0,0,0,0)");
		g.fillStyle = grd;
		g.fillRect(0, 0, 128, 128);
		this.blob = canvasTexture(c);
	}

	static async load(loader: Loader) {
		const d = "/models/players/";
		const [main, lod, bat, ball, info, ...textures] = await Promise.all([
			loader.model(`${d}cricketer.glb`, 6),
			loader.model(`${d}cricketer_lod1.glb`, 1),
			loader.model(`${d}bat.glb`),
			loader.model(`${d}ball.glb`),
			loader.json<Record<string, ClipInfo>>(`${d}anims.json`),
			loader.texture(`${d}kit_ind_shirt.webp`),
			loader.texture(`${d}kit_ind_trousers.webp`),
			loader.texture(`${d}kit_pak_shirt.webp`),
			loader.texture(`${d}kit_pak_trousers.webp`),
			loader.texture(`${d}kit_ump_shirt.webp`),
			loader.texture(`${d}kit_ump_trousers.webp`),
			loader.texture(`${d}kit_shirt_normal.webp`, false),
			loader.texture(`${d}kit_trousers_normal.webp`, false),
		]);
		return new PlayerKit({
			source: main.scene,
			lod: lod.scene,
			clips: main.animations,
			info,
			bat: bat.scene,
			ball: ball.scene,
			textures,
		});
	}

	/** Shared materials: one set per side, so 15 players stay cheap to draw. */
	private material(src: THREE.MeshStandardMaterial, side: TeamId | "ump", mirrored = false): THREE.Material {
		const key = `${src.name}:${/Shirt|Trousers|Cap|Helmet|Pads|Gloves|Shoes/.test(src.name) ? side : "all"}${mirrored && src.name === "M_Shirt" ? ":mirror" : ""}`;
		const found = this.materials.get(key);
		if (found) return found;
		const m = src.clone();
		m.envMapIntensity = 0.85;
		if (src.name === "M_Shirt" || src.name === "M_Trousers") {
			const shirt = src.name === "M_Shirt";
			m.map = shirt ? this.kits[side].shirt : this.kits[side].trousers;
			m.normalMap = shirt ? this.shirtNormal : this.trouserNormal;
			if (mirrored && shirt) {
				// Shirt UVs are symmetric, so flipping U puts the lettering the right way round again.
				m.map = flipU(m.map as THREE.Texture);
				m.normalMap = flipU(m.normalMap as THREE.Texture);
			}
			m.normalScale.set(1, 1);
			m.roughness = 0.68;
			m.color.set(0xffffff);
			clothRim(m);
		} else if (side === "pak" && /Cap|Helmet|Pads|Gloves|Shoes/.test(src.name)) {
			// The gear is modelled in navy; swapping green and blue turns it bottle green and leaves white alone.
			m.onBeforeCompile = (s) => {
				s.fragmentShader = s.fragmentShader.replace(
					"#include <color_fragment>",
					"#include <color_fragment>\nif (diffuseColor.b > diffuseColor.g) diffuseColor.rgb = diffuseColor.rbg * vec3(0.7, 0.72, 0.9);",
				);
			};
			m.customProgramCacheKey = () => "pak-gear";
		} else if (src.name === "M_Skin") {
			m.roughness = 0.74;
			skinWarmth(m);
		} else if (src.name === "M_Eyes") {
			m.roughness = 0.12;
		}
		this.materials.set(key, m);
		return m;
	}

	private decal(text: string, kind: "name" | "number", ink: string, outline: string) {
		const [w, h] = kind === "name" ? [512, 128] : [256, 256];
		const [c, g] = canvas(w, h);
		g.textAlign = "center";
		g.textBaseline = "middle";
		const size = kind === "name" ? Math.min(104, 1500 / Math.max(text.length, 5) / 1.35) : 236;
		g.font = `800 ${size}px "Barlow Condensed", sans-serif`;
		g.lineWidth = kind === "name" ? 0 : 12;
		g.strokeStyle = outline;
		if (kind === "number") g.strokeText(text, w / 2, h / 2 + 12);
		g.fillStyle = ink;
		g.fillText(text, w / 2, h / 2 + (kind === "name" ? 6 : 12));
		const t = canvasTexture(c);
		t.flipY = false;
		return new THREE.MeshStandardMaterial({
			map: t,
			transparent: true,
			roughness: 0.6,
			polygonOffset: true,
			polygonOffsetFactor: -3,
			side: THREE.FrontSide,
			depthWrite: false,
		});
	}

	create(costume: Costume, side: TeamId | "ump", player?: Player): Actor {
		const root = cloneSkinned(this.source) as THREE.Object3D;
		const keep = new Set([...COMMON, `Head_${player?.head ?? "C"}`, ...GEAR[costume]]);
		const own: (THREE.Material | THREE.Texture)[] = [];
		const lefty = (costume === "batter" ? player?.hand : player?.bowl?.arm) === "L";
		if (player) for (const d of ["Decal_Name", "Decal_Number", "Decal_ChestNumber"]) keep.add(d);
		const high: THREE.SkinnedMesh[] = [];
		const drop: THREE.Object3D[] = [];
		root.traverse((o) => {
			const mesh = o as THREE.SkinnedMesh;
			if (!mesh.isMesh) return;
			const name = meshName(mesh);
			if (!keep.has(name)) {
				drop.push(mesh);
				return;
			}
			mesh.frustumCulled = false;
			mesh.castShadow = !name.startsWith("Decal");
			mesh.receiveShadow = true;
			if (name.startsWith("Decal") && player) {
				const team = TEAMS[side as TeamId];
				const m = this.decal(
					name === "Decal_Name" ? player.short.toUpperCase() : String(player.number),
					name === "Decal_Name" ? "name" : "number",
					side === "ind" ? "#ffffff" : "#f6f7e8",
					team.id === "ind" ? "#0b2f86" : "#064427",
				);
				// A mirrored left-hander would otherwise wear his name backwards.
				if (lefty && m.map) {
					m.map.wrapS = THREE.RepeatWrapping;
					m.map.repeat.x = -1;
					m.map.offset.x = 1;
				}
				own.push(m, m.map as THREE.Texture);
				mesh.material = m;
				mesh.castShadow = false;
			} else mesh.material = this.material(mesh.material as THREE.MeshStandardMaterial, side, lefty);
			high.push(mesh);
		});
		for (const o of drop) o.removeFromParent();
		const low = this.bindLod(high[0] as THREE.SkinnedMesh, keep, side, lefty);
		return new Actor(this, root, { costume, side, player, lefty, high, low, own, blob: this.blob });
	}

	/** Skin the low-detail meshes to the high-detail skeleton so one animation drives both. */
	private bindLod(ref: THREE.SkinnedMesh, keep: Set<string>, side: TeamId | "ump", lefty: boolean) {
		const out: THREE.SkinnedMesh[] = [];
		const order = new Map(ref.skeleton.bones.map((b, i) => [b.name, i]));
		this.lod.traverse((o) => {
			const mesh = o as THREE.SkinnedMesh;
			if (!mesh.isSkinnedMesh) return;
			const name = meshName(mesh);
			if (!keep.has(name) || name.startsWith("Decal")) return;
			let geo = mesh.userData.remapped as THREE.BufferGeometry | undefined;
			if (!geo) {
				geo = mesh.geometry.clone();
				const si = geo.getAttribute("skinIndex");
				const next = new Uint16Array(si.count * 4);
				for (let i = 0; i < si.count; i++)
					for (let k = 0; k < 4; k++) {
						const bone = mesh.skeleton.bones[si.getComponent(i, k)];
						next[i * 4 + k] = order.get(bone?.name ?? "") ?? 0;
					}
				geo.setAttribute("skinIndex", new THREE.BufferAttribute(next, 4));
				mesh.userData.remapped = geo;
			}
			const m = new THREE.SkinnedMesh(geo, this.material(mesh.material as THREE.MeshStandardMaterial, side, lefty));
			m.name = `lod_${name}`;
			m.bind(ref.skeleton, ref.bindMatrix);
			m.frustumCulled = false;
			m.castShadow = m.receiveShadow = true;
			m.visible = false;
			ref.parent?.add(m);
			out.push(m);
		});
		return out;
	}
}

function flipU(t: THREE.Texture): THREE.Texture {
	const c = t.clone();
	c.wrapS = THREE.RepeatWrapping;
	c.repeat.x = -1;
	c.offset.x = 1;
	c.needsUpdate = true;
	return c;
}

/** Meshes with several materials are split by the loader into children of a named group. */
function meshName(o: THREE.Object3D): string {
	const known =
		/^(Body|Head_[A-F]|Kit_Shirt|Kit_Trousers|Shoes|Cap|Helmet|(Keeper)?(Pad|Glove)_[LR]|Umpire_Hat|Decal_\w+)$/;
	let n: THREE.Object3D | null = o;
	while (n) {
		const base = n.name.replace(/Geometry(_\d+)?$/, "").replace(/_\d+$/, "");
		if (known.test(base)) return base;
		n = n.parent;
	}
	return o.name;
}

/** Stadium light catching the nap of the cloth. */
function clothRim(m: THREE.MeshStandardMaterial) {
	m.onBeforeCompile = (s) => {
		s.fragmentShader = s.fragmentShader.replace(
			"#include <opaque_fragment>",
			`float eRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.2);
			outgoingLight += diffuseColor.rgb * eRim * 0.55 + eRim * 0.018;
			#include <opaque_fragment>`,
		);
	};
}
/** Cheap subsurface: red bleeds past the terminator. */
function skinWarmth(m: THREE.MeshStandardMaterial) {
	m.onBeforeCompile = (s) => {
		s.fragmentShader = s.fragmentShader.replace(
			"#include <opaque_fragment>",
			`float eRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.4);
			outgoingLight += diffuseColor.rgb * vec3(0.34, 0.10, 0.05) * (0.35 + eRim);
			#include <opaque_fragment>`,
		);
	};
}

export interface PlayOptions {
	fade?: number;
	speed?: number;
	from?: number;
	/** Move the actor with the clip's recorded travel. Defaults to true for one-shot clips. */
	travel?: boolean;
	/** Clip to settle into afterwards. */
	next?: string;
}

interface ActorParts {
	costume: Costume;
	side: TeamId | "ump";
	player?: Player;
	lefty: boolean;
	high: THREE.SkinnedMesh[];
	low: THREE.SkinnedMesh[];
	own: (THREE.Material | THREE.Texture)[];
	blob: THREE.Texture;
}

export class Actor {
	readonly group = new THREE.Group();
	readonly player?: Player;
	readonly costume: Costume;
	readonly bones: THREE.Bone[];
	readonly lefty: boolean;
	heading = 0;
	hidden = false;
	/** Current clip and its local time. */
	clip = "";
	private readonly kit: PlayerKit;
	private readonly mixer: THREE.AnimationMixer;
	private readonly parts: ActorParts;
	private action?: THREE.AnimationAction;
	private options: PlayOptions = {};
	private readonly lastRoot = new THREE.Vector3();
	private readonly socketBat: THREE.Object3D;
	private readonly socketBall: THREE.Object3D;
	private readonly head: THREE.Object3D;
	private readonly blob: THREE.Mesh;
	private bat?: THREE.Object3D;
	private finished = false;

	constructor(kit: PlayerKit, model: THREE.Object3D, parts: ActorParts) {
		this.kit = kit;
		this.parts = parts;
		this.player = parts.player;
		this.costume = parts.costume;
		this.lefty = parts.lefty;
		this.group.add(model);
		if (parts.lefty) model.scale.x *= -1;
		this.mixer = new THREE.AnimationMixer(model);
		this.bones = (parts.high[0] as THREE.SkinnedMesh).skeleton.bones;
		const find = (n: string) => model.getObjectByName(n) as THREE.Object3D;
		this.socketBat = find("socket_bat");
		this.socketBall = find("socket_ball");
		this.head = find("head");
		this.blob = new THREE.Mesh(
			new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2),
			new THREE.MeshBasicMaterial({
				map: parts.blob,
				transparent: true,
				depthWrite: false,
				polygonOffset: true,
				polygonOffsetFactor: -4,
			}),
		);
		this.blob.renderOrder = 2;
		this.group.add(this.blob);
	}

	giveBat() {
		if (this.bat) return;
		this.bat = this.kit.bat.clone();
		if (this.lefty) this.bat.scale.x *= -1;
		this.socketBat.add(this.bat);
	}
	get time() {
		return this.action?.time ?? 0;
	}
	get done() {
		return this.finished;
	}
	infoOf(name: string): ClipInfo {
		const i = this.kit.info[name];
		if (!i) throw new Error(`No clip ${name}`);
		return i;
	}

	play(name: string, o: PlayOptions = {}): this {
		const info = this.infoOf(name);
		const clip = this.kit.clips.get(name);
		if (!clip) return this;
		if (this.clip === name && info.loop) {
			if (this.action) this.action.timeScale = o.speed ?? 1;
			return this;
		}
		const next = this.mixer.clipAction(clip);
		const prev = this.action;
		const same = prev === next;
		next.reset();
		next.time = o.from ?? 0;
		next.setLoop(info.loop ? THREE.LoopRepeat : THREE.LoopOnce, Number.POSITIVE_INFINITY);
		next.clampWhenFinished = true;
		next.timeScale = o.speed ?? 1;
		next.enabled = true;
		next.setEffectiveWeight(1);
		next.play();
		if (prev && !same) prev.crossFadeTo(next, o.fade ?? 0.2, false);
		this.action = next;
		this.clip = name;
		this.options = { travel: !info.loop, ...o };
		this.finished = false;
		rootAt(info, next.time, this.lastRoot);
		return this;
	}
	/** Step round on the spot rather than swivel. `by` is the angle still to turn. */
	pivot(by: number) {
		if (Math.abs(by) < 0.9 || !/^(ready|idle)/.test(this.clip)) return;
		this.play(by > 0 !== this.lefty ? "turn_left" : "turn_right", { fade: 0.12, travel: false, next: "ready" });
	}
	/** One of three ways to stand about, fixed for each player so a side never moves in step. */
	loiter(o: PlayOptions = {}) {
		const n = [...(this.player?.id ?? "")].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
		const name = ["idle", "idle_2", "idle"][n % 3] as string;
		return this.play(name, { from: ((n % 97) / 97) * this.infoOf(name).duration, ...o });
	}
	setSpeed(v: number) {
		if (this.action) this.action.timeScale = v;
	}

	place(x: number, z: number, heading: number) {
		this.group.position.set(x, 0, z);
		this.heading = heading;
		this.group.rotation.y = heading;
	}

	/** A clip-space point (contact, release, grab) in world space, given where the root will be. */
	toWorld(p: readonly [number, number, number], heading = this.heading, at?: { x: number; z: number }): THREE.Vector3 {
		const v = new THREE.Vector3(this.lefty ? -p[0] : p[0], p[1], p[2]).applyAxisAngle(
			new THREE.Vector3(0, 1, 0),
			heading,
		);
		v.x += at?.x ?? this.group.position.x;
		v.z += at?.z ?? this.group.position.z;
		return v;
	}

	/** Pick a locomotion clip for this ground speed. */
	locomote(speed: number, idle = "ready") {
		// Let a pivot or a skid to a halt play out unless the player has to set off again.
		if (!this.finished && speed < 1.4 && /^(run_stop|turn_)/.test(this.clip)) return;
		if (speed < 0.35) {
			if (/^(jog|sprint)$/.test(this.clip)) this.play("run_stop", { fade: 0.14, travel: false, next: idle });
			else this.play(idle, { fade: 0.28 });
		} else {
			const name = speed < 2.3 ? "walk" : speed < 5.2 ? "jog" : "sprint";
			this.play(name, { fade: 0.18, speed: clamp(speed / (this.infoOf(name).speed ?? speed), 0.55, 1.6) });
		}
	}

	update(dt: number) {
		this.mixer.update(dt);
		const a = this.action;
		if (!a) return;
		const info = this.infoOf(this.clip);
		if (this.options.travel && !info.loop) {
			const now = rootAt(info, a.time, new THREE.Vector3());
			const d = now.clone().sub(this.lastRoot);
			this.lastRoot.copy(now);
			if (this.lefty) d.x *= -1;
			d.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading);
			this.group.position.x += d.x;
			this.group.position.z += d.z;
		}
		this.group.rotation.y = this.heading;
		if (!info.loop && a.time >= info.duration - 0.02 && !this.finished) {
			this.finished = true;
			if (this.options.next) this.play(this.options.next, { fade: 0.35 });
		}
	}

	/** Swap mesh detail by apparent size and skip anything off screen. */
	cull(camera: THREE.PerspectiveCamera, frustum: THREE.Frustum, quality: Quality) {
		const c = new THREE.Vector3(this.group.position.x, 1, this.group.position.z);
		this.group.visible = !this.hidden && frustum.intersectsSphere(new THREE.Sphere(c, 1.9));
		if (!this.group.visible) return;
		const size = 1.8 / (camera.position.distanceTo(c) * Math.tan((camera.fov * Math.PI) / 360) * 2);
		const near = size * quality.lodBias > 0.13;
		for (const m of this.parts.high) m.visible = near || m.name.startsWith("Decal");
		for (const m of this.parts.low) m.visible = !near;
		this.blob.position.y = 0.012;
	}

	handPosition(out = new THREE.Vector3()) {
		return this.socketBall.getWorldPosition(out);
	}
	headPosition(out = new THREE.Vector3()) {
		return this.head.getWorldPosition(out);
	}
	batTip(out = new THREE.Vector3()) {
		return this.socketBat.localToWorld(out.set(0, 0.62, 0));
	}
	get position(): Vec3 {
		return this.group.position;
	}

	dispose() {
		this.mixer.stopAllAction();
		this.group.removeFromParent();
		for (const o of this.parts.own) o.dispose();
	}
}
