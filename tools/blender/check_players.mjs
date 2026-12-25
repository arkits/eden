// Run from the project root with node tools/blender/check_players.mjs
import { readFile, stat } from "node:fs/promises";
import assert from "node:assert/strict";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { Matrix4, Quaternion, Vector3 } from "three";
import sharp from "sharp";

const base = "public/models/players/";
const specs = JSON.parse(await readFile(base + "anims.json", "utf8"));
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const shots =
	"drive_straight drive_cover drive_on cut pull hook sweep flick loft_straight loft_cover slog_mid defend_front defend_back late_cut leave".split(
		" ",
	);
const grabs =
	"pickup_run pickup_still dive_L dive_R slide_stop catch_high catch_low catch_run keep_take keep_take_L keep_take_R".split(
		" ",
	);
const releases = "bowl_fast bowl_spin throw_over throw_under".split(" ");
const loops =
	"bat_stance bat_run bat_idle bat_dejected bowl_run idle ready walk jog sprint keep_crouch celebrate_run clap huddle ump_idle idle_2 idle_3".split(
		" ",
	);
const clips = [
	...new Set([
		...shots,
		...grabs,
		...releases,
		...loops,
		..."turn_left turn_right run_stop bat_trigger bat_turn bat_slide bat_fifty bat_bowled bowl_follow_idle drop keep_stump appeal celebrate_fist celebrate_jump disappoint hands_on_head high_five ump_out ump_four ump_six ump_wide ump_noball ump_bye ump_tv".split(
			" ",
		),
	]),
];
const heads = "ABCDEF".split("").map((h) => "Head_" + h);
const meshes = [
	...heads,
	..."Body Kit_Shirt Kit_Trousers Shoes Cap Helmet Pad_L Pad_R Glove_L Glove_R KeeperGlove_L KeeperGlove_R KeeperPad_L KeeperPad_R Umpire_Hat Decal_Name Decal_Number Decal_ChestNumber".split(
		" ",
	),
];
const materials = "Skin Shirt Trousers Shoes Cap Helmet Pads Gloves Hair Eyes Decal".split(" ").map((x) => "M_" + x);
const bones = "hips spine chest neck head socket_bat socket_ball".split(" ");
for (const s of ["L", "R"]) {
	for (const b of ["thigh", "shin", "foot", "clavicle", "upperarm", "forearm", "hand"]) bones.push(b + "_" + s);
	for (const d of ["thumb", "index", "middle", "ring", "pinky"])
		for (let i = 1; i <= 3; i++) bones.push(d + "_0" + i + "_" + s);
}
const byName = (a) => new Map(a.map((x) => [x.getName(), x]));
const exact = (a, b, message) => assert.deepEqual([...a].sort(), [...b].sort(), message);
const near = (a, b, e, msg) => assert(Math.abs(a - b) < e, msg + " " + a + " vs " + b);
const finite = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
const triCount = (m) => m.listPrimitives().reduce((a, p) => a + p.getIndices().getCount() / 3, 0);
function evaluate(anim, t, joints) {
	const values = new Map();
	for (const channel of anim.listChannels()) {
		const node = channel.getTargetNode(),
			path = channel.getTargetPath();
		const sampler = channel.getSampler(),
			time = sampler.getInput().getArray(),
			output = sampler.getOutput();
		let i = 0;
		while (i + 1 < time.length && time[i + 1] <= t) i++;
		const j = Math.min(time.length - 1, i + 1);
		const u = i === j ? 0 : (t - time[i]) / (time[j] - time[i]);
		const C = path === "rotation" ? Quaternion : Vector3;
		const a = new C().fromArray(output.getElement(i, [])),
			b = new C().fromArray(output.getElement(j, []));
		if (!values.has(node)) values.set(node, {});
		values.get(node)[path] = path === "rotation" ? a.slerp(b, u) : a.lerp(b, u);
	}
	const world = {};
	for (const joint of joints) {
		const p = values.get(joint);
		const m = new Matrix4().compose(
			p?.translation ?? new Vector3(...joint.getTranslation()),
			p?.rotation ?? new Quaternion(...joint.getRotation()),
			new Vector3(1, 1, 1),
		);
		const parent = joint.getParentNode();
		world[joint.getName()] = parent ? m.premultiply(world[parent.getName()]) : m;
	}
	return world;
}
function footwear(nodes, joints) {
	const soles = [];
	// Shoe vertices are rigid. Convert once to the local frame of each ankle.
	for (const p of nodes.get("Shoes").getMesh().listPrimitives()) {
		const indices = p.getAttribute("JOINTS_0"),
			weights = p.getAttribute("WEIGHTS_0"),
			positions = p.getAttribute("POSITION");
		const inverse = joints.map((j) => new Matrix4().fromArray(j.getWorldMatrix()).invert());
		for (let i = 0; i < positions.getCount(); i++) {
			const j = indices.getElement(i, [])[0];
			near(weights.getElement(i, [])[0], 1, 0.0001, "shoe weighting");
			const local = new Vector3(...positions.getElement(i, [])).applyMatrix4(inverse[j]);
			soles.push([joints[j].getName(), local]);
		}
	}
	return soles;
}
function checkGround(anim, joints, soles) {
	const name = anim.getName();
	const frames = Math.round(specs[name].duration * 30);
	let minimum = Infinity;
	for (let i = 0; i <= frames; i++) {
		const pose = evaluate(anim, i / 30, joints);
		const root = new Vector3().setFromMatrixPosition(pose.hips);
		near(root.x, 0, 0.0001, name + " centred hips X");
		near(root.z, 0, 0.0001, name + " centred hips Z");
		for (const [joint, p] of soles) {
			const a = pose[joint].elements;
			minimum = Math.min(minimum, a[1] * p.x + a[5] * p.y + a[9] * p.z + a[13]);
		}
	}
	assert(minimum >= -0.001, name + " foot penetration " + minimum);
}
function checkTravel(anim, joints, d) {
	const name = anim.getName();
	const turn = name.startsWith("turn_");
	const sign = name === "turn_left" ? 1 : -1;
	if (turn) {
		assert.equal(d.rootRotation.length, d.rootMotion.length);
		near(d.rootRotation[0][1], 0, 1e-6, name);
		near(d.rootRotation.at(-1)[1], sign * Math.PI / 2, 1e-6, name);
	}
	const stationary = new Map();
	let flight = 0;
	for (const [i, [time, x, y, z]] of d.rootMotion.entries()) {
		const m = evaluate(anim, time, joints);
		let yaw = 0;
		if (turn) {
			const row = d.rootRotation[i];
			assert(finite(row, 2));
			near(row[0], time, 1e-6, name);
			if (i) assert(sign * (row[1] - d.rootRotation[i - 1][1]) > 0);
			yaw = row[1];
		} else {
			near(z, d.speed * time, 1e-5, name + " speed");
		}
		let airborne = true;
		for (const side of ["L", "R"]) {
			const foot = m["foot_" + side];
			const spike = new Vector3(0, -0.10657, 0.16).applyMatrix4(foot)
				.applyAxisAngle(new Vector3(0, 1, 0), yaw).add(new Vector3(x, y, z));
			if (spike.y < 0.035) airborne = false;
			if (turn) {
				const inside = (side === "L") === (sign > 0);
				if (inside ? i < 8 : i > 6) continue;
				near(spike.y, 0, 0.001, name + " planted");
			} else if (spike.y > 0.0005) {
				stationary.delete(side);
				continue;
			}
			if (stationary.has(side)) near(spike.distanceTo(stationary.get(side)), 0, 0.002, name + " skate " + i);
			stationary.set(side, spike);
		}
		if (airborne) flight++;
	}
	if (name === "sprint") assert(flight >= 2, "sprint flight phase");
}
function checkAnimation(anim, joints) {
	const name = anim.getName(),
		d = specs[name];
	assert.equal(d.loop, loops.includes(name), name);
	assert(d.duration > 0 && d.events);
	const durations = anim.listSamplers().map((s) => {
		const times = s.getInput().getArray();
		for (const t of times) near(t * 30, Math.round(t * 30), 0.00005, name + " off 30fps grid");
		assert(s.getOutput().getArray().every(Number.isFinite));
		return times.at(-1);
	});
	near(Math.max(...durations), d.duration, 1e-5, name);
	const rows = d.rootMotion;
	assert(rows.length >= 2 && rows.every((r, i) => finite(r, 4) && (!i || r[0] > rows[i - 1][0])));
	near(rows[0][0], 0, 1e-5, name);
	near(rows.at(-1)[0], d.duration, 1e-5, name);
	if (name.startsWith("turn_") || (d.speed && d.speed > 2.2)) checkTravel(anim, joints, d);
	if (["walk", "jog", "sprint", "bowl_run", "bat_run", "celebrate_run"].includes(name)) {
		assert(d.speed > 0);
		near(rows.at(-1)[3] - rows[0][3], d.speed * d.duration, 1e-4, name);
		if (name === "bowl_run") assert.equal(d.speed, 5.5);
	}
	const event = shots.includes(name)
		? "contact"
		: grabs.includes(name)
			? "grab"
			: releases.includes(name)
				? "release"
				: name === "keep_stump"
					? "break"
					: null;
	if (event) {
		const t = d.events[event],
			point = d[event + "Point"];
		assert(t > 0 && t <= d.duration && finite(point, 3), name + " " + event);
		if (event === "contact") assert(t >= 0.3 && t <= 0.45);
		const m = evaluate(anim, t, joints);
		if (event === "contact" || event === "release" || name.startsWith("pickup")) {
			const p =
				event === "contact"
					? new Vector3(0, 0.69, 0.016).applyMatrix4(m.socket_bat)
					: new Vector3().setFromMatrixPosition(m.socket_ball);
			near(p.distanceTo(new Vector3(...point)), 0, 0.001, name + " socket");
		}
	}
	if (d.loop) {
		const a = evaluate(anim, 0, joints),
			b = evaluate(anim, d.duration, joints);
		for (const k of bones)
			for (let j = 0; j < 16; j++) near(a[k].elements[j], b[k].elements[j], 0.002, name + " seam " + k);
	}
}
exact(Object.keys(specs), clips, "metadata");
let bind;
for (const file of ["cricketer", "cricketer_lod1", "bat", "ball"]) {
	const path = base + file + ".glb",
		size = (await stat(path)).size;
	const root = (await io.read(path)).getRoot();
	assert(root.listExtensionsRequired().some((e) => e.extensionName === "EXT_meshopt_compression"));
	assert(root.listTextures().every((t) => t.getMimeType() === "image/webp"));
	const nodes = byName(root.listNodes());
	for (const n of root.listNodes()) assert.deepEqual(n.getScale(), [1, 1, 1]);
	const total = root.listMeshes().reduce((t, m) => t + triCount(m), 0);
	const xyz = (node) =>
		node
			.getMesh()
			.listPrimitives()
			.map((p) => p.getAttribute("POSITION"));
	const limits = (ns, axis, lo) =>
		Math[lo ? "min" : "max"](...ns.flatMap((n) => xyz(nodes.get(n)).map((a) => a[lo ? "getMin" : "getMax"]([])[axis])));
	if (file.startsWith("cricketer")) {
		const small = file.endsWith("lod1");
		assert(size <= (small ? 4 : 14) * 1e6);
		exact(
			root
				.listNodes()
				.filter((n) => n.getMesh())
				.map((n) => n.getName()),
			meshes,
			file,
		);
		exact(
			root.listMaterials().map((m) => m.getName()),
			materials,
			file,
		);
		assert.equal(root.listSkins().length, 1);
		const sk = root.listSkins()[0],
			joints = sk.listJoints();
		assert(joints.length < 70);
		exact(
			joints.map((j) => j.getName()),
			bones,
			file,
		);
		const rest = joints.map((j) => [j.getName(), j.getParentNode()?.getName(), ...j.getWorldMatrix()]);
		if (small) assert.deepEqual(rest, bind);
		else bind = rest;
		for (const key of ["socket_ball", "socket_bat"]) assert.equal(nodes.get(key).listChildren().length, 0);
		for (const key of meshes) {
			const n = nodes.get(key);
			assert.equal(n.getSkin(), sk);
			for (const p of n.getMesh().listPrimitives()) {
				for (const attr of ["POSITION", "NORMAL", "JOINTS_0", "WEIGHTS_0", "TEXCOORD_0"])
					assert(p.getAttribute(attr), key + " " + attr);
				if (key.startsWith("Decal_")) {
					const uv = p.getAttribute("TEXCOORD_0");
					assert.deepEqual(uv.getMin([]), [0, 0]);
					assert.deepEqual(uv.getMax([]), [1, 1]);
				}
			}
		}
		near(limits(["Shoes"], 1, true), 0, 0.001, "feet");
		for (const h of heads) near(limits([h], 1, false), 1.8, 0.013, h + " height");
		const geared = meshes
			.filter((k) => !k.startsWith("Keeper") && !["Cap", "Umpire_Hat", ...heads.slice(1)].includes(k))
			.reduce((t, k) => t + triCount(nodes.get(k).getMesh()), 0);
		assert(small ? geared >= 5000 && geared <= 8000 : geared >= 25000 && geared <= 40000, geared);
		const anims = root.listAnimations();
		if (!small || anims.length)
			exact(
				anims.map((a) => a.getName()),
				clips,
				file,
			);
		if (anims.length) {
			const soles = footwear(nodes, joints);
			for (const a of anims) {
				checkAnimation(a, joints);
				checkGround(a, joints, soles);
			}
			const named = byName(anims);
			const end = evaluate(named.get("bat_trigger"), specs.bat_trigger.duration, joints);
			for (const shot of shots) {
				const start = evaluate(named.get(shot), 0, joints);
				for (const k of bones)
					for (let j = 0; j < 16; j++) near(start[k].elements[j], end[k].elements[j], 0.002, shot + " trigger " + k);
			}
		}
		console.log(
			file,
			size,
			"bytes,",
			total,
			"total tris,",
			geared,
			"geared,",
			joints.length,
			"bones,",
			anims.length,
			"clips",
		);
	} else {
		const ns = [...nodes.keys()];
		if (file === "bat") {
			near(limits(ns, 1, true), 0, 0.0001, "bat handle");
			near(limits(ns, 1, false), 0.86, 0.0001, "bat toe");
		} else
			for (let k = 0; k < 3; k++)
				for (const lo of [true, false]) near(Math.abs(limits(ns, k, lo)), 0.036, 0.0007, "ball radius");
		console.log(file, size, "bytes,", total, "tris");
	}
}
for (const kind of ["shirt", "trousers"])
	for (const key of ["ind", "pak", "ump", "normal"]) {
		const file = base + "kit_" + (key === "normal" ? kind + "_normal" : key + "_" + kind) + ".webp";
		const m = await sharp(file).metadata();
		assert.equal(m.format, "webp");
		assert.equal(m.width, kind === "shirt" ? 2048 : 1024);
		assert.equal(m.width, m.height);
	}
console.log("Player contract passed.");
