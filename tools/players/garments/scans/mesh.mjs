// The game's meshes for the Python steps, and back again.
// node mesh.mjs pose  tools/out/scans/idle.json [port]   the kit as it hangs on a standing player, from the studio
// node mesh.mjs read  body.glb tools/out/scans           meshes and occlusion maps of the body
// node mesh.mjs write body.glb out.glb tools/out/scans   put the new shapes (new.json) and maps (*.new.webp) in
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
	.registerExtensions(ALL_EXTENSIONS)
	.registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const [job, from, to, dir] = process.argv.slice(2);

if (job === "pose") {
	const { chromium } = await import("playwright");
	const { GPU } = await import("../../../gpu.mjs");
	const browser = await chromium.launch({ channel: "chromium", args: GPU });
	const page = await browser.newPage();
	await page.goto(`http://localhost:${to ?? 5173}/tools/players/studio/?q=high&venue=lords&team=ind&opponent=eng`);
	await page.waitForFunction(() => document.title === "ready", null, { timeout: 60000 });
	const kit = await page.evaluate(() => {
		const s = window.studio;
		s.clear();
		const actor = s.put("fielder", "ind", 2, "idle", 0.5, 0, 0, 0);
		actor.group.updateMatrixWorld(true);
		const out = {};
		const at = new s.THREE.Vector3();
		actor.group.traverse((o) => {
			if (!o.isSkinnedMesh || !/M_Shirt|M_Trousers|M_Skin$/.test(o.material.name)) return;
			const { position, uv } = o.geometry.attributes;
			const key = `${o.material.name}_${position.count}`;
			if (out[key]) return;
			const [P, U] = [[], []];
			for (let i = 0; i < position.count; i++) {
				o.getVertexPosition(i, at).applyMatrix4(o.matrixWorld);
				P.push(...at.toArray().map((x) => +x.toFixed(5)));
				U.push(uv.getX(i), uv.getY(i));
			}
			out[key] = { P, U, I: [...o.geometry.index.array] };
		});
		return out;
	});
	writeFileSync(from, JSON.stringify(kit));
	await browser.close();
} else if (job === "read") {
	const root = (await io.read(from)).getRoot();
	for (const t of root.listTextures()) writeFileSync(`${to}/${t.getName()}.webp`, t.getImage());
	const out = {};
	for (const n of root.listNodes()) {
		const p = n.getMesh()?.listPrimitives()[0];
		if (!p) continue;
		const list = (name) => [...p.getAttribute(name).getArray()];
		out[n.getName()] = {
			P: list("POSITION"),
			N: list("NORMAL"),
			U: list("TEXCOORD_0"),
			I: [...p.getIndices().getArray()],
		};
	}
	writeFileSync(`${to}/body.json`, JSON.stringify(out));
} else if (job === "write") {
	const doc = await io.read(from);
	const shapes = JSON.parse(readFileSync(`${dir}/new.json`));
	for (const n of doc.getRoot().listNodes()) {
		const shape = shapes[n.getName()];
		if (!shape) continue;
		const p = n.getMesh().listPrimitives()[0];
		p.getAttribute("POSITION").setArray(new Float32Array(shape.P));
		p.getAttribute("NORMAL").setArray(new Float32Array(shape.N));
		const tangent = p.getAttribute("TANGENT");
		if (!tangent) continue;
		const t = tangent.getArray().slice();
		for (let i = 0; i < t.length / 4; i++) {
			const a = t.subarray(i * 4, i * 4 + 3);
			const b = shape.N.slice(i * 3, i * 3 + 3);
			const along = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
			for (let c = 0; c < 3; c++) a[c] -= along * b[c];
			const length = Math.hypot(...a) || 1;
			for (let c = 0; c < 3; c++) a[c] /= length;
		}
		tangent.setArray(t);
	}
	for (const t of doc.getRoot().listTextures()) {
		const file = `${dir}/${t.getName()}.new.webp`;
		if (existsSync(file)) t.setImage(readFileSync(file));
	}
	await io.write(to, doc);
} else throw new Error("pose, read or write");
