import * as THREE from "three";
import { clamp, DEG } from "../core/math.ts";
import { TEAMS } from "../data/teams.ts";
import { VENUES } from "../data/venues.ts";
import { type Actor, OFFICIALS } from "../render/players.ts";
import { Poser } from "../render/posing.ts";
import { ahead, aim, frameIn } from "./freecam.ts";
import { nameOf, type Person, playerOf, type SceneDoc, SHAPES, START_CLIP, writeScene } from "./scene.ts";
import type { Stage } from "./stage.ts";

/** Frames a picture takes to settle. Each one adds to the last, which smooths the edges and the soft shadows. */
const SETTLE = 40;
/** How many of those are drawn at a time, so that the page stays alive. */
const BATCH = 4;
/** Bones that only follow others or carry cloth. A saved scene leaves them out. */
const HELPERS = /twist|sleeve|hem|socket|eye/;

interface Member {
	/** What they are made of. A change of any of it needs a new body. */
	key: string;
	actor: Actor;
}
interface Taking {
	left: number;
	release: () => void;
	done: (picture: Blob) => void;
	failed: (e: Error) => void;
}

/** Puts a scene from photo mode on the ground, and takes its picture. */
export class PhotoSet {
	readonly stage: Stage;
	readonly poser: Poser;
	doc: SceneDoc;
	private cast: Member[] = [];
	private taking?: Taking;
	private readonly refocus: () => void;

	constructor(stage: Stage, doc: SceneDoc) {
		this.stage = stage;
		this.doc = doc;
		const spare = this.create({ who: "umpire", costume: "umpire", bat: false } as Person);
		this.poser = new Poser(stage.kit, spare.bones);
		spare.dispose();
		this.refocus = stage.world.keepFocus();
		stage.ball.streak = false;
		stage.camera.manual = (camera) => this.hold(camera);
		this.show(doc);
	}

	/** Bring the ground in line with a scene. Call it after any change to one. */
	show(doc = this.doc) {
		this.doc = doc;
		const spare = this.cast;
		this.cast = doc.people.map((p) => {
			const key = `${p.who}|${p.costume}|${p.bat}`;
			const at = spare.findIndex((m) => m.key === key);
			return at < 0 ? { key, actor: this.create(p) } : (spare.splice(at, 1)[0] as Member);
		});
		for (const { actor } of spare) actor.dispose();
		this.stage.setCast(this.cast.map((m) => m.actor));
		doc.people.forEach((_, i) => {
			this.pose(i);
		});
		this.light();
		this.stage.mood = doc.crowd;
		this.setBall();
	}

	private create({ who, costume, bat }: Person): Actor {
		const { kit, world } = this.stage;
		const found = playerOf(who);
		const face = who === "umpire" ? OFFICIALS.main : OFFICIALS.leg;
		const a = found ? kit.create(costume, found.side, found.player) : kit.create("umpire", "ump", undefined, face);
		if (bat) a.giveBat();
		world.scene.add(a.group);
		return a;
	}

	actor(i: number) {
		return this.cast[i]?.actor;
	}
	/** Seconds in the clip somebody starts from. */
	length(p: Person) {
		return this.stage.kit.info[p.clip]?.duration ?? 0;
	}
	/** The pose somebody has in the scene. */
	private struck(p: Person, a: Actor) {
		// Files may name a clip that is no more.
		if (p.clip && !this.stage.kit.info[p.clip]) p.clip = START_CLIP[p.costume];
		p.seconds = clamp(p.seconds, 0, this.length(p));
		return this.poser.pose({
			clip: p.clip,
			time: p.seconds,
			flip: a.flips(p.clip),
			lefty: a.lefty,
			bat: p.bat,
			grip: p.grip && p.bat,
			ground: p.ground,
			sliders: p.sliders,
		});
	}
	/** One person has changed, and is made of the same as before. */
	pose(i: number) {
		const [p, a] = [this.doc.people[i], this.actor(i)];
		if (!p || !a) return;
		const face = (n: string) => clamp(p.sliders[`face.${n}`] ?? 0, 0, 1);
		a.strike(this.struck(p, a), {
			blink: face("blink"),
			jawOpen: face("jawOpen"),
			smile: face("smile"),
			effort: face("effort"),
		});
		a.capOff(!p.cap);
		a.worn = { ...a.worn, dirt: p.dirt, sweat: p.sweat };
		a.group.position.set(p.x, p.height, p.z);
		a.group.rotation.y = p.heading * DEG;
		a.group.updateMatrixWorld(true);
		if (this.doc.ball.by === i) this.setBall();
	}
	setBall() {
		const { ball } = this.stage;
		const { where, by, x, y, z } = this.doc.ball;
		const holder = this.actor(by);
		ball.object.visible = where === "place" || (where === "hand" && !!holder);
		if (where === "hand" && holder) holder.handPosition(ball.position);
		// It is 3.6 cm from its middle to the seam.
		else ball.position.set(x, Math.max(y, 0.036), z);
		ball.clearTrail();
	}
	/** Shadows are at their sharpest around whoever is nearest to the camera. */
	private light() {
		const { camera: c, people } = this.doc;
		const by = people.map(({ x, z }) => ({ x, z, d: Math.hypot(x - c.x, z - c.z) })).sort((a, b) => a.d - b.d);
		const first = by[0];
		if (!first) return this.stage.world.setFocus(c.x, c.z, 15);
		const near = by.filter((p) => Math.hypot(p.x - first.x, p.z - first.z) < 14);
		const mid = (k: "x" | "z") => (Math.min(...near.map((p) => p[k])) + Math.max(...near.map((p) => p[k]))) / 2;
		const [x, z] = [mid("x"), mid("z")];
		const far = Math.max(...near.map((p) => Math.hypot(p.x - x, p.z - z)));
		this.stage.world.setFocus(x, z, clamp(far + 3, 5, 20));
	}

	/** The middle of somebody's chest, or another bone of theirs. */
	spot(i: number, bone = "chest", out = new THREE.Vector3()) {
		const a = this.actor(i);
		const b = a?.bones[this.stage.kit.rig.names.indexOf(bone)];
		return b ? b.getWorldPosition(out) : undefined;
	}
	/** Metres straight ahead of the camera to a point. */
	private depth(at: THREE.Vector3) {
		const { camera } = this.doc;
		return at
			.clone()
			.sub(new THREE.Vector3(camera.x, camera.y, camera.z))
			.dot(ahead(camera));
	}
	private hold(camera: THREE.PerspectiveCamera) {
		const lens = this.doc.camera;
		const { world } = this.stage;
		const from = new THREE.Vector3(lens.x, lens.y, lens.z);
		const nearest = Math.min(
			...this.cast.flatMap((_, i) => ["hips", "head"].map((b) => this.spot(i, b)?.distanceTo(from) ?? 1e3)),
			1e3,
		);
		const frame = frameIn(camera.aspect, 1, SHAPES[lens.shape]);
		aim(lens, camera, 1 / frame.height, Math.max(0.1, nearest - 0.9));
		const kept = lens.follow >= 0 && this.spot(lens.follow, "head");
		const away = kept ? this.depth(kept) : 0;
		// Somebody behind the camera leaves the focus where it was.
		if (away > 0.2) lens.focus = Math.min(away, 400);
		if (!lens.blur) world.setDof();
		// The picture is only part of the window, and the blur goes by the width of either.
		else world.setDof(from.addScaledVector(ahead(lens), lens.focus), (lens.blur * frame.width) / camera.aspect);
	}

	tick(dt: number) {
		const { taking, stage } = this;
		if (!taking) {
			this.light();
			stage.update(dt, dt);
			stage.render(dt, dt);
			return;
		}
		for (let i = 0; i < BATCH; i++) stage.render(0, 1 / 60);
		taking.left -= BATCH;
		if (taking.left > 0) return;
		this.taking = undefined;
		// The canvas is only good for reading until the browser shows it.
		stage.world.renderer.domElement.toBlob((picture) => {
			if (picture) taking.done(picture);
			else taking.failed(new Error("This device could not make a picture that large."));
		}, "image/png");
		taking.release();
		stage.render(0, 1 / 60);
	}

	get busy() {
		return this.taking !== undefined;
	}
	/** How many pixels a picture with this many along its longer side would have. */
	size(long: number) {
		const { renderer, camera } = this.stage.world;
		const most = Math.min(long, renderer.capabilities.maxTextureSize);
		const shape = SHAPES[this.doc.camera.shape] ?? camera.aspect;
		const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
		return shape > 1
			? { width: even(most), height: even(most / shape) }
			: { width: even(most * shape), height: even(most) };
	}
	/** A PNG of just what is in the frame. `tick` draws it, and nothing should change until it is done. */
	picture(long: number): Promise<Blob> {
		const { width, height } = this.size(long);
		return new Promise((done, failed) => {
			this.taking = { left: SETTLE, release: this.stage.world.hold(width, height), done, failed };
		});
	}

	/** The scene as a file, with where everything ended up for whoever reads it without the game. */
	file() {
		const { doc } = this;
		const { names } = this.stage.kit.rig;
		const list = (v: THREE.Vector3 | THREE.Quaternion) => v.toArray();
		const people = doc.people.map((p, i) => {
			const a = this.actor(i) as Actor;
			a.group.updateMatrixWorld(true);
			const found = playerOf(p.who);
			const joints: Record<string, number[]> = {};
			const turns: Record<string, number[]> = {};
			for (const [b, name] of names.entries()) {
				const bone = a.bones[b];
				if (!bone || HELPERS.test(name)) continue;
				joints[name] = list(bone.getWorldPosition(new THREE.Vector3()));
				turns[name] = list(bone.quaternion);
			}
			return {
				name: nameOf(p.who),
				team: found && TEAMS[found.side].name,
				leftHanded: a.lefty,
				scale: [a.width, a.stature, a.width],
				...(a.hasBat && { batTip: list(a.batTip()) }),
				joints,
				turns,
			};
		});
		const { camera, ball } = doc;
		return writeScene(doc, {
			about: [
				"Made in Eden's photo mode, which can open this file again. docs/PHOTO_MODE.md in the source explains it.",
				"Metres and degrees. The pitch runs along Z with the striker's stumps at z = 10.06 and the bowler's at z = -10.06. Y is up. A heading of 0 faces +Z and 90 faces +X.",
				"Sliders are added to the clip at that moment. `resolved` is only for reading: world positions of the joints, and each bone's own turn as a quaternion [x, y, z, w] from its parent.",
			],
			resolved: {
				ground: VENUES[doc.venue].name,
				people,
				...(ball.where !== "none" && { ball: list(this.stage.ball.position) }),
				camera: { at: [camera.x, camera.y, camera.z], ahead: list(ahead(camera)) },
			},
		});
	}

	/** Leave the ground as it was found. */
	dispose() {
		this.taking?.release();
		this.taking?.failed(new Error("Photo mode was closed."));
		this.taking = undefined;
		const { stage } = this;
		stage.setCast();
		for (const { actor } of this.cast) actor.dispose();
		this.cast = [];
		stage.camera.manual = undefined;
		stage.world.setDof();
		stage.ball.streak = true;
		stage.ball.object.visible = false;
		this.refocus();
	}
}
