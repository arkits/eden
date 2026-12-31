// Plays clips the way the game does, feet held to the grass and all, and hands back the poses it ends up with.
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createServer } from "vite";
import { Body, MOVING, NAMES } from "./body.mjs";

const DIR = "public/models/players/";
const server = await createServer({
	configFile: false,
	logLevel: "error",
	appType: "custom",
	optimizeDeps: { noDiscovery: true },
	server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
const [{ Actor, PlayerKit }, { Arms, Legs, Motion, rigOf }, { TEAMS }] = await Promise.all(
	["/src/render/players.ts", "/src/render/motion.ts", "/src/data/teams.ts"].map((f) => server.ssrLoadModule(f)),
);
export const close = () => server.close();

const bytes = new Uint8Array(readFileSync(`${DIR}anims.glb`));
const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.buffer, "");
const joints = (root) => NAMES.map((n) => root.getObjectByName(n));
const rig = rigOf(joints(scene));

function motion(clip) {
	const times = clip.frames.map((_, i) => i / clip.fps);
	const list = (get) => clip.frames.flatMap((f) => get(f).toArray());
	const tracks = NAMES.map(
		(n, i) =>
			new THREE.QuaternionKeyframeTrack(
				`${n}.quaternion`,
				times,
				list((f) => f.q[i]),
			),
	);
	for (const i of MOVING)
		tracks.push(
			new THREE.VectorKeyframeTrack(
				`${NAMES[i]}.position`,
				times,
				list((f) => f.o[i]),
			),
		);
	return new Motion(new THREE.AnimationClip(clip.name, times.at(-1), tracks), rig);
}

/** Only made for the clips that are played. */
class Motions extends Map {
	constructor(clips) {
		super();
		this.clips = clips;
	}
	has(name) {
		return this.clips.has(name);
	}
	get(name) {
		if (!super.has(name) && this.has(name)) this.set(name, motion(this.clips.get(name)));
		return super.get(name);
	}
}

export class Live {
	constructor({ info, clips }) {
		this.info = info;
		this.motions = new Motions(clips);
	}
	/** Let go of everything that was made for the clips so far. */
	forget() {
		this.motions.clear();
		for (const c of this.motions.clips.values()) c.forget();
	}
	actor(costume) {
		const { players } = TEAMS.ind;
		const player = players.find((p) => (costume === "keeper" ? p.role === "wk" : p.role !== "wk" && p.hand === "R"));
		const kit = Object.assign(Object.create(PlayerKit.prototype), {
			rig,
			info: this.info,
			motions: this.motions,
			arms: new Arms(rig),
			legs: new Legs(rig),
			contact: new Map(),
		});
		const model = scene.clone();
		return new Actor(kit, model, joints(model), {
			player: costume === "umpire" ? undefined : player,
			costume,
			side: "ind",
			details: [{ always: [], bare: [], hat: [], face: [] }],
			shadows: [],
			own: [],
			blob: new THREE.Mesh(),
		});
	}
	/** Where a variant of a stroke sits between the others: the height and the line it was drawn for. */
	stroke(clip) {
		const name = clip.info.stroke ?? clip.name;
		const space = this.info[name].blendSpace;
		if (!space)
			return { height: Math.max(0.12, this.info[name].contactPoint[1]), line: this.info[name].contactPoint[0] };
		for (const [x, row] of space.grid.entries())
			for (const [y, node] of row.entries())
				if (node.clip === clip.name) return { height: Math.max(0.12, space.heights[y]), line: space.lines[x] };
	}
	/** Every pose of a clip on somebody, with the frame of the clip that each belongs to. */
	run(clip, costume) {
		this.motions.set(clip.name, motion(clip));
		const a = this.actor(costume);
		const name = clip.info.stroke ?? clip.name;
		a.place(0, 0, 0);
		if (clip.info.stroke ?? clip.info.events.contact) {
			a.play("bat_trigger", { fade: 0, from: 0.48, travel: false });
			a.update(1 / 60);
			const { height, line } = this.stroke(clip);
			a.play(name, { fade: 0.13, from: 0.1, stroke: { height: height * a.stature, line, step: new THREE.Vector3() } });
		} else a.play(name, { fade: 0 });
		const out = [];
		const last = clip.frames.length - 1;
		// Somebody who walks or runs is on the move.
		const pace = clip.info.loop ? (clip.info.speed ?? 0) * a.stature : 0;
		for (let k = 0; k < 1200 && a.clip === name; k++) {
			a.group.position.z += pace / 60;
			a.update(1 / 60);
			const i = Math.round(a.time * clip.fps);
			if (i > last || (out.length && a.time <= out.at(-1).time)) break;
			const body = new Body();
			for (const [b, bone] of a.bones.entries()) body.q[b].copy(bone.quaternion);
			for (const b of MOVING) body.o[b].copy(a.bones[b].position);
			out.push({ i, time: a.time, body: body.solve() });
		}
		return out;
	}
}
