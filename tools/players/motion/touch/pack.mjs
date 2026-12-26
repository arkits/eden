// Read the shipped clips into tables and write them back the way install.mjs packs a bake.
import { execFileSync } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { B, Body, Clip, MOVING, NAMES, REST, vec } from "./body.mjs";

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
	.registerExtensions(ALL_EXTENSIONS)
	.registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const DIR = "public/models/players/";

const committed = (revision) => (f) =>
	execFileSync("git", ["show", `${revision}:${DIR}${f}`], { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] });

/** Every clip at a git revision, or as `file` reads them. */
export async function load(revision, file = committed(revision)) {
	const info = JSON.parse(file("anims.json").toString());
	const doc = await io.readBinary(new Uint8Array(file("anims.glb")));
	const clips = new Map();
	for (const a of doc.getRoot().listAnimations()) {
		const channels = a.listChannels().map((c) => ({
			bone: B[c.getTargetNode().getName()],
			turns: c.getTargetPath() === "rotation",
			out: c.getSampler().getOutput(),
			times: c.getSampler().getInput(),
		}));
		const longest = channels.reduce((n, c) => (c.times.getCount() > n.getCount() ? c.times : n), channels[0].times);
		const n = longest.getCount();
		const fps = Math.round((n - 1) / longest.getScalar(n - 1));
		const c = info[a.getName()];
		const v = [];
		const frames = Array.from({ length: n }, (_, i) => {
			const body = new Body();
			for (const { bone, turns, out } of channels) {
				out.getElement(Math.min(i, out.getCount() - 1), v);
				if (turns) body.q[bone].fromArray(v).normalize();
				else body.o[bone].fromArray(v);
			}
			if (!c.loop) body.root.fromArray(c.rootMotion[i], 1);
			return body.solve();
		});
		clips.set(a.getName(), new Clip(a.getName(), c, fps, frames));
	}
	return { doc, info, clips };
}

const round = (v) => Math.round(v * 1e5) / 1e5 + 0;
const negate = (q) => q.set(-q.x, -q.y, -q.z, -q.w);

/** Put a clip into the document, replacing the one of the same name. */
export function store({ doc, info }, clip) {
	const root = doc.getRoot();
	const buffer = root.listBuffers()[0];
	const nodes = new Map(root.listNodes().map((n) => [n.getName(), n]));
	const old = root.listAnimations().find((a) => a.getName() === clip.name);
	if (old) {
		for (const s of old.listSamplers()) for (const x of [s.getInput(), s.getOutput()]) x?.dispose();
		for (const c of old.listChannels()) c.dispose();
		for (const s of old.listSamplers()) s.dispose();
	}
	const anim = old ?? doc.createAnimation(clip.name);
	const { frames, fps } = clip;
	const n = frames.length;
	const input = (count) =>
		doc
			.createAccessor()
			.setType("SCALAR")
			.setBuffer(buffer)
			.setArray(Float32Array.from({ length: count }, (_, i) => i / fps));
	const [all, one] = [input(n), input(1)];
	const track = (bone, target, size, value) => {
		const values = new Float32Array(n * size);
		frames.forEach((f, i) => {
			value(f).toArray(values, i * size);
		});
		let still = true;
		for (let i = size; i < values.length && still; i++) still = Math.abs(values[i] - values[i % size]) < 1e-6;
		const data = still ? values.slice(0, size) : values;
		const out = doc
			.createAccessor()
			.setType(size === 4 ? "VEC4" : "VEC3")
			.setBuffer(buffer);
		if (size === 4) out.setNormalized(true).setArray(Int16Array.from(data, (v) => Math.round(v * 32767)));
		else out.setArray(data);
		const sampler = doc
			.createAnimationSampler()
			.setInput(still ? one : all)
			.setOutput(out)
			.setInterpolation("LINEAR");
		anim.addSampler(sampler);
		anim.addChannel(
			doc.createAnimationChannel().setTargetNode(nodes.get(bone)).setTargetPath(target).setSampler(sampler),
		);
	};
	for (const [i, bone] of NAMES.entries()) {
		// Neighbours must lie on the same side of the sphere, or the filter and a plain lerp both spin the long way.
		for (let k = 1; k < n; k++) if (frames[k].q[i].dot(frames[k - 1].q[i]) < 0) negate(frames[k].q[i]);
		const moved = frames.some((f) => Math.abs(f.q[i].w) < 1 - 1e-7);
		if (moved) track(bone, "rotation", 4, (f) => f.q[i]);
	}
	for (const i of MOVING) {
		if (i === B.hips || frames.some((f) => f.o[i].distanceTo(REST[i]) > 1e-5))
			track(NAMES[i], "translation", 3, (f) => f.o[i]);
	}
	mark(clip);
	info[clip.name] = {
		...clip.info,
		duration: round((n - 1) / fps),
		...(clip.info.loop
			? {}
			: { rootMotion: frames.map((f, i) => [round(i / fps), round(f.root.x), round(f.root.y), round(f.root.z)]) }),
	};
}

/** Where the hand, glove or bat meets the ball, relative to the travel at that moment. */
function mark(clip) {
	const { events } = clip.info;
	const point = (name, bone, offset) => {
		const b = clip.event(name);
		clip.info[`${name}Point`] = b.at(bone, offset).sub(b.root).toArray().map(round);
	};
	if (events.contact) point("contact", "socket_bat", vec(0, 0.69, 0.018));
	if (events.release) point("release", "socket_ball");
}

export async function write({ doc, info }, dir) {
	doc
		.createExtension(EXTMeshoptCompression)
		.setRequired(true)
		.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
	await io.write(`${dir}anims.glb`, doc);
	writeFileSync(`${dir}anims.json`, JSON.stringify(info));
	console.log(`${dir}anims.glb`, (statSync(`${dir}anims.glb`).size / 1e6).toFixed(2), "MB");
}
