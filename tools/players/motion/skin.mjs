// Unpacks the arms, shirt, trousers and a head of the finished body for `clear.py`, which keeps hands out of the cloth.
// node tools/players/motion/skin.mjs   writes tools/out/skin/*
import { mkdirSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

const root = new URL("../../../", import.meta.url).pathname;
const out = `${root}tools/out/skin/`;
mkdirSync(out, { recursive: true });
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const meta = {};
for (const [file, wanted] of [
	["body", ["Arms", "Shirt", "Trousers"]],
	["heads", ["Head_A"]],
]) {
	const doc = await io.read(`${root}public/models/players/${file}.glb`);
	const bones = doc
		.getRoot()
		.listSkins()[0]
		.listJoints()
		.map((j) => j.getName());
	for (const node of doc.getRoot().listNodes()) {
		const name = node.getName();
		if (!node.getMesh() || !wanted.includes(name)) continue;
		const m = node.getWorldMatrix();
		const all = { p: [], n: [], j: [], w: [] };
		for (const p of node.getMesh().listPrimitives())
			for (let i = 0; i < p.getAttribute("POSITION").getCount(); i++) {
				const [x, y, z] = p.getAttribute("POSITION").getElement(i, []);
				all.p.push(...[0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]));
				all.n.push(...p.getAttribute("NORMAL").getElement(i, []));
				all.j.push(...p.getAttribute("JOINTS_0").getElement(i, []));
				all.w.push(...p.getAttribute("WEIGHTS_0").getElement(i, []));
			}
		for (const [k, v] of Object.entries(all)) writeFileSync(`${out}${name}.${k}`, new Float32Array(v));
		meta[name] = bones;
	}
}
writeFileSync(`${out}meta.json`, JSON.stringify(meta));
console.log(Object.keys(meta));
