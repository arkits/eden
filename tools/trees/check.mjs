// Inspect the decoded GLB too. Khronos' validator skips the meshopt stream.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { validateBytes } from "gltf-validator";
import { MeshoptDecoder } from "meshoptimizer";
import sharp from "sharp";

const out = "tools/out/trees/";
const dir = process.argv.includes("--public") ? "public/models/" : out;
const path = dir === out ? out : `${dir}stadiums/`;
const glb = `${dir === out ? out : `${dir}props/`}trees.glb`;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const bytes = statSync(glb).size;
assert(bytes <= 6000000);
for (const file of [glb, `${path}shalimar/stadium.glb`]) {
	const { issues } = await validateBytes(readFileSync(file));
	assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages.slice(0, 5)));
	console.log(file, statSync(file).size, "bytes", issues.numErrors, "errors", issues.numWarnings, "warnings");
}
const root = (await io.read(glb)).getRoot();
assert.deepEqual(
	root
		.listExtensionsRequired()
		.map((e) => e.extensionName)
		.sort(),
	["EXT_meshopt_compression", "EXT_texture_webp", "KHR_mesh_quantization"],
);
const [bark, leaves] = root.listMaterials();
assert.equal(root.listMaterials().length, 2);
assert.equal(bark.getName(), "M_Bark");
assert.equal(leaves.getName(), "M_Leaves");
assert(leaves.getDoubleSided() && leaves.getAlphaMode() === "MASK");
for (const mat of [bark, leaves]) {
	assert.equal(mat.getBaseColorTexture().getMimeType(), "image/webp");
	assert.equal(mat.getNormalTexture().getMimeType(), "image/webp");
}
// Distinct RGB on transparent samples survives WebP encoding, including at the alpha edge.
const pixels = await sharp(leaves.getBaseColorTexture().getImage()).raw().toBuffer();
let gutter = 0,
	bad = 0;
for (let i = 0; i < pixels.length; i += 4) {
	if (pixels[i + 3] > 10) continue;
	gutter++;
	if (pixels[i + 1] < 9 || pixels[i + 1] > 218) bad++;
}
assert(gutter > pixels.length / 16 && bad / gutter < 0.01, [gutter, bad]);
const variants = [
	"neem_A",
	"neem_B",
	"raintree_A",
	"raintree_B",
	"banyan_A",
	"banyan_B",
	"ashoka",
	"cypress",
	"datepalm",
	"coconut",
];
assert.equal(root.listNodes().length, variants.length * 3);
const positions = new Map();
for (const shape of variants) {
	const xyz = [],
		counts = [];
	for (let l = 0; l < 3; l++) {
		const node = root.listNodes().find((n) => n.getName() === `${shape}_LOD${l}`);
		assert(node);
		assert.deepEqual(node.getWorldMatrix(), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
		const parts = node.getMesh().listPrimitives();
		assert.deepEqual(
			parts.map((p) => p.getMaterial().getName()),
			["M_Bark", "M_Leaves"],
		);
		let triangles = 0;
		for (const p of parts) {
			const pos = p.getAttribute("POSITION"),
				norm = p.getAttribute("NORMAL"),
				color = p.getAttribute("COLOR_0");
			const idx = p.getIndices().getArray();
			assert(idx.every((i) => i < pos.getCount()));
			triangles += idx.length / 3;
			const uv = p.getAttribute("TEXCOORD_0");
			assert(uv?.getArray().every(Number.isFinite));
			assert(p.getAttribute("TANGENT").getArray().every(Number.isFinite));
			const isLeaf = p.getMaterial() === leaves;
			const phases = new Set();
			let aoMin = 1,
				aoMax = 0,
				windMax = 0;
			for (let i = 0; i < pos.getCount(); i++) {
				const pt = pos.getElement(i, []);
				assert(pt.every(Number.isFinite));
				xyz.push(pt);
				assert(Math.abs(Math.hypot(...norm.getElement(i, [])) - 1) < 0.02);
				const [ao, wind, phase] = color.getElement(i, []);
				assert([ao, wind, phase].every((x) => x >= 0 && x <= 1));
				if (!isLeaf && pt[1] < 0.05) assert.equal(wind, 0);
				aoMin = Math.min(aoMin, ao);
				aoMax = Math.max(aoMax, ao);
				windMax = Math.max(windMax, wind);
				phases.add(phase);
			}
			if (isLeaf) {
				assert(
					aoMax > 0.88 && aoMax - aoMin > 0.27 && windMax === 1 && phases.size >= 16,
					`${shape} ${[aoMax, aoMin, windMax, phases.size]}`,
				);
				for (let i = 0; i < idx.length; i += 3) {
					const phase = color.getElement(idx[i], [])[2];
					for (const j of [1, 2]) assert.equal(color.getElement(idx[i + j], [])[2], phase);
				}
			}
		}
		assert(triangles >= [6000, 1600, 400][l] && triangles <= [12000, 2400, 600][l]);
		counts.push(triangles);
	}
	positions.set(shape, xyz);
	console.log(shape, counts.join("/"));
}
for (const city of ["shalimar", "marine", "lords", "mcg", "newlands", "gully", "colosseum"]) {
	// Gully places its trees with the pavement in env_gully.py, outside the tree staging directory.
	const folder = city === "gully" ? "public/models/stadiums/gully/" : `${path + city}/`;
	const rows = JSON.parse(readFileSync(`${folder}trees.json`));
	const { lights } = JSON.parse(readFileSync(`public/models/stadiums/${city}/stadium.json`));
	const towers = lights.filter((l) => l.pos[1] > 35);
	if (city === "shalimar") assert(rows.length >= 150 && rows.length <= 190);
	let min = Infinity,
		max = 0,
		low = Infinity,
		high = 0;
	for (const { s, p, yaw, k, tint } of rows) {
		assert(
			p.length === 3 &&
				p.every(Number.isFinite) &&
				tint.length === 3 &&
				tint.every((x) => x > 0 && Number.isFinite(x)) &&
				k > 0 &&
				Number.isFinite(yaw),
		);
		const c = Math.cos(yaw) * k,
			sin = Math.sin(yaw) * k;
		const promenade = city === "marine" && p[0] < 90 && p[0] > 80 && Math.abs(p[2]) < 24;
		let height = 0;
		for (const [x, y, z] of positions.get(s)) {
			const X = x * c + z * sin + p[0],
				Z = z * c - x * sin + p[2];
			const radius = Math.sqrt(X * X + Z * Z);
			height = Math.max(height, y * k);
			min = Math.min(min, radius);
			max = Math.max(max, radius);
			if (promenade) assert(X > 82.4 && Math.abs(Z) < 0.3 * X);
			else if (city === "gully") {
				// Roadside canopies overhang the pavement. The four banks stand on rooftops.
				assert(Math.abs(X) > 6 || (y * k + p[1] > 2.4 && Math.abs(X) > 1.8), `tree in lane ${[X, y * k + p[1], Z]}`);
				for (const { pos } of towers) assert(y * k + p[1] < pos[1] - 4.1);
				continue;
			} else if (city === "shalimar") assert(radius > 107.1 && radius < 145);
			else if (city === "colosseum") assert(radius > 125);
			else assert(radius > 111);
			for (const { pos } of towers) assert((X - pos[0]) ** 2 + (Z - pos[2]) ** 2 > 4.1 ** 2);
		}
		low = Math.min(low, height);
		high = Math.max(high, height);
	}
	console.log(
		city,
		rows.length,
		"placements, radial extent and max heights per instance (m)",
		[min, max, low, high].map((n) => n.toFixed(2)),
	);
}
