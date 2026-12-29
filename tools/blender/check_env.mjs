// node tools/blender/check_env.mjs — check the decoded production assets.
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { Matrix4, Ray, Vector3 } from "three";

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const base = "public/models/";
const vec = (p) => new Vector3(...p);
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const finite = (p) => p?.length === 3 && p.every(Number.isFinite);
const near = (a, b, e = 0.003) => assert.ok(Math.abs(a - b) < e, `${a} not within ${e} of ${b}`);
async function load(path) {
	const root = (await io.read(path)).getRoot();
	const size = (await stat(path)).size;
	assert(root.listExtensionsRequired().some((e) => e.extensionName === "EXT_meshopt_compression"));
	for (const tex of root.listTextures()) assert.equal(tex.getMimeType(), "image/webp");
	const groups = new Map();
	let calls = 0,
		tris = 0;
	for (const node of root.listNodes()) {
		if (!node.getMesh()) continue;
		const name = node.getName();
		const mat = new Matrix4().fromArray(node.getWorldMatrix());
		const parts = [];
		for (const p of node.getMesh().listPrimitives()) {
			calls++;
			const pos = p.getAttribute("POSITION"),
				idx = p.getIndices().getArray();
			const color = p.getAttribute("COLOR_0");
			assert(color && color.getCount() === pos.getCount(), name + " COLOR_0");
			const points = Array.from({ length: pos.getCount() }, (_, i) => vec(pos.getElement(i, [])).applyMatrix4(mat));
			const uv = p.getAttribute("TEXCOORD_0");
			assert(points.every((v) => Number.isFinite(v.lengthSq())));
			const material = p.getMaterial();
			if (
				["M_Canopy", "M_Galvanised", "M_Precast", "M_LahoriBrick", "M_Sandstone", "M_Terracotta", "M_Pavers", "M_Bank"]
					.includes(material.getName())
			) {
				assert(
					uv && material.getBaseColorTexture() && material.getNormalTexture() && material.getMetallicRoughnessTexture(),
					`${material.getName()} missing surface maps`,
				);
			}
			parts.push({ points, idx, uv, material: material.getName(), color,
				day: p.getAttribute("_GI_DAY"), night: p.getAttribute("_GI_NIGHT"),
			});
			tris += idx.length / 3;
		}
		assert(!groups.has(name));
		groups.set(name, { parts, node });
	}
	const materials = root.listMaterials().length;
	console.log(`${path}  ${size} bytes  ${tris} tris  ${materials} materials  ${calls} calls`);
	return { groups, materials, calls, tris, size, textures: root.listTextures() };
}
// Check the actual attribute after welding, quantization and meshopt decoding.
function checkLighting(groups) {
	for (const { parts } of groups.values()) {
		for (const { material, points, day, night } of parts) {
			const lit = [
				"M_Precast", "M_LahoriBrick", "M_Sandstone", "M_Terracotta", "M_Pavers", "M_Bank",
				"M_Galvanised", "M_Trim", "M_Paint", "M_Bronze", "M_Seats", "M_Canopy", "M_Gilt", "M_Glaze",
			].includes(material);
			for (const gi of [day, night]) {
				assert.equal(Boolean(gi), lit, `${material} unexpected GI coverage`);
				if (!gi) continue;
				assert.equal(gi.getCount(), points.length, material);
				assert.equal(gi.getType(), "VEC4", material);
				assert(gi.getNormalized() && gi.getArray() instanceof Uint8Array, material);
				const min = gi.getMin([]), max = gi.getMax([]);
				assert(max[1] > min[1], `${material} missing light variation`);
				assert.equal(min[3], 255, material);
			}
			if (lit) {
				const other = night.getArray();
				assert(day.getArray().some((v, i) => v !== other[i]), `${material} identical bakes`);
			}
		}
	}
}
function outside(a, b, c) {
	// Project every triangle onto the unit ellipse. Test all edges and the
	// interior, so a triangle spanning the ground cannot escape this test.
	let pos = 0,
		neg = 0;
	for (const [p, q] of [
		[a, b],
		[b, c],
		[c, a],
	]) {
		const x = p.x / 72,
			z = p.z / 76,
			dx = q.x / 72 - x,
			dz = q.z / 76 - z;
		const t = Math.max(0, Math.min(1, -(x * dx + z * dz) / (dx * dx + dz * dz || 1)));
		if ((x + t * dx) ** 2 + (z + t * dz) ** 2 < 1) return false;
		const cross = x * dz - z * dx;
		if (cross > 1e-10) pos++;
		if (cross < -1e-10) neg++;
	}
	return pos !== 3 && neg !== 3;
}
function covers(a, b, c, x, z) {
	const u = (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
	const v = (c.x - b.x) * (z - b.z) - (c.z - b.z) * (x - b.x);
	const w = (a.x - c.x) * (z - c.z) - (a.z - c.z) * (x - c.x);
	return (Math.min(u, v, w) > -1e-6 || Math.max(u, v, w) < 1e-6) && Math.abs(u + v + w) > 1e-5;
}
function checkUV(part, mode) {
	const { points, uv } = part;
	assert(uv && uv.getCount() === points.length);
	const corners = new Set();
	for (let i = 0; i < uv.getCount(); i++) {
		const [x, y] = uv.getElement(i, []);
		assert(Number.isFinite(x));
		assert(y >= 0 && y <= 1);
		if (mode === "unit") assert(x >= 0 && x <= 1);
		corners.add([Math.round(x), Math.round(y)].join());
	}
	if (mode === "unit") for (const key of ["0,0", "1,0", "0,1", "1,1"]) assert(corners.has(key));
	for (let j = 0; j < part.idx.length; j += 3) {
		const [a, b, c] = part.idx.subarray(j, j + 3);
		for (const [k, l] of [
			[a, b],
			[b, c],
			[c, a],
		]) {
			const [u, v] = uv.getElement(k, []),
				[s, t] = uv.getElement(l, []);
			if (v === t) {
				if (mode === "linear") near(Math.abs(u - s) * 8, points[k].distanceTo(points[l]), 0.015);
				const p = points[k],
					q = points[l];
				assert((p.x * q.z - p.z * q.x) * (s - u) > 0, part.material + " reversed horizontal UV");
			}
			if (u === s) assert((points[l].y - points[k].y) * (t - v) < 0, part.material + " reversed vertical UV");
		}
	}
}
for (const city of ["marine", "shalimar", "lords", "mcg", "newlands", "gully", "colosseum"]) {
	const street = city === "gully";
	const path = base + "stadiums/" + city + "/";
	const { groups, materials, calls, tris, size } = await load(path + "stadium.glb");
	checkLighting(groups);
	assert(materials <= 40 && calls <= 80 && tris >= (street ? 35000 : 300000) && tris <= 450000 && size <= 12000000);
	const required = {
		Screen_1: "Screen",
		Screen_2: "Screen",
		...(street ? { Precast: "Precast", LahoriBrick: "LahoriBrick" } : { Boards_Inner: "Boards", SightScreen_N: "Sight", SightScreen_S: "Sight" }),
		Lamps: "Lamps",
		Glass: "Glass",
		Flags: "Flags",
		Signs: "Signs",
		...(city === "colosseum" ? { Sandstone: "Sandstone", Gilt: "Gilt" } : { Canopy: "Canopy" }),
		LightStrip: "LightStrip",
	};
	// Foliage comes from the instanced trees, never from legacy crossed cards.
	assert(!groups.has("Leaves0") && !groups.has("Leaves1"));
	if (city === "marine") {
		required.Ribbon = "Ribbon";
		required.Bay = "Bay";
	} else if (city === "shalimar" || city === "colosseum" || street) assert(!groups.has("Ribbon"));
	else required.Ribbon = "Ribbon";
	for (const [name, m] of Object.entries(required)) {
		const g = groups.get(name);
		assert(g, name);
		assert.equal(g.parts.length, 1);
		const p = g.parts[0];
		assert.equal(p.material, "M_" + m);
		if (["Screen", "Flags", "Lamps"].includes(m)) checkUV(p, "unit");
		if (m === "Signs" || m === "Canopy") {
			assert.equal(p.uv?.getCount(), p.points.length);
			for (let j = 0; j < p.uv.getCount(); j++) {
				const uv = p.uv.getElement(j, []);
				assert(uv.every(Number.isFinite));
				if (m === "Signs") assert(uv.every((v) => v >= 0 && v <= 1), "sign outside atlas");
			}
		}
		if (["Boards", "Ribbon"].includes(m)) checkUV(p, "linear");
		if (m === "Boards") {
			near(Math.min(...p.points.map((v) => v.y)), 0);
			near(Math.max(...p.points.map((v) => v.y)), 0.9);
		}
	}
	const { sun, cameras, lights } = await json(path + "stadium.json");
	assert(finite(sun) && sun[1] > 0 && lights.length >= 4 && lights.every((l) => finite(l.pos)));
	if (city === "colosseum") assert.equal(lights.filter(l => l.pos[1] >= 35).length, 4);
	const rays = [];
	for (const k of ["end_N", "end_S", "side_E", "side_W", "beauty"]) {
		const o = k === "beauty" ? cameras[k][0] : cameras[k];
		assert(finite(o));
		for (const t of [
			[0, 0, 0],
			[0, 0, 10.06],
			[0, 0, -10.06],
		]) {
			const dir = vec(t).sub(vec(o));
			rays.push([new Ray(vec(o), dir.clone().normalize()), dir.length()]);
		}
	}
	assert(finite(cameras.beauty[1]));
	const bins = new Map();
	const key = (x, z) => x * 1000 + z;
	const seats = await readFile(path + "seats.bin");
	const count = seats.length / 16;
	assert(Number.isInteger(count) && (street ? count >= 200 && count <= 400 : count >= 18000 && count <= 28000));
	const rows = [];
	for (let i = 0; i < count; i++) {
		const [x, y, z, yaw] = [0, 4, 8, 12].map((j) => seats.readFloatLE(i * 16 + j));
		assert(finite([x, y, z]) && Number.isFinite(yaw));
		if(street) assert(Math.abs(x)>7 && -Math.sin(yaw)*x>7 || Math.abs(z)>21 && -Math.cos(yaw)*z>21);
		else assert((-Math.sin(yaw) * x - Math.cos(yaw) * z) / Math.hypot(x, z) > 0.99);
		const row = { x, y, z, pan: false, terrace: false };
		rows.push(row);
		const k = key(Math.floor(x), Math.floor(z));
		if (!bins.has(k)) bins.set(k, []);
		bins.get(k).push(row);
	}
	if (city === "colosseum") {
		// A wide walk and an arched gallery separate each pair of raked banks.
		const levels = [...new Set(rows.map((r) => r.y))].sort((a, b) => a - b);
		assert.equal(levels.length, 38);
		assert.equal(levels.filter((y, i) => i && y - levels[i - 1] > 6).length, 2);
		const radii = rows.map(({ x, z }) => Math.hypot(x, z));
		assert(Math.max(...radii) - Math.min(...radii) > 50);
	}
	const hit = new Vector3();
	for (const [name, g] of groups)
		for (const { points, idx } of g.parts) {
			for (let j = 0; j < idx.length; j += 3) {
				const a = points[idx[j]],
					b = points[idx[j + 1]],
					c = points[idx[j + 2]];
				if(street){
                    // Even diagonals must sit entirely beyond a kerb or an end of the street.
                    const points=[a,b,c];
                    assert(points.every(p=>p.x>7)||points.every(p=>p.x< -7)||points.every(p=>p.z>21)||points.every(p=>p.z< -21),name+" inside lane "+a.toArray());
                } else assert(outside(a, b, c), name + " intersects 72/76 ellipse " + a.toArray());
				for (const [ray, max] of rays) {
					assert(
						!ray.intersectTriangle(a, b, c, false, hit) || hit.distanceTo(ray.origin) > max,
						name + " blocks camera",
					);
				}
				if (!["Seats", "Precast"].includes(name) || Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y) > 0.009) continue;
				const x1 = Math.floor(Math.max(a.x, b.x, c.x)),
					z1 = Math.floor(Math.max(a.z, b.z, c.z));
				for (let x = Math.floor(Math.min(a.x, b.x, c.x)); x <= x1; x++)
					for (let z = Math.floor(Math.min(a.z, b.z, c.z)); z <= z1; z++)
						for (const row of bins.get(key(x, z)) || []) {
							if (!covers(a, b, c, row.x, row.z)) continue;
							if (name === "Seats" && Math.abs(row.y - a.y) < 0.01) row.pan = true;
							// At Gully, spectators sit directly on the precast stoops and parapets.
							if (name === "Precast" && Math.abs(row.y - a.y - (street ? 0 : 0.445)) < 0.01) row.terrace = true;
						}
			}
		}
	const missing = rows.filter((r) => (!street && !r.pan) || !r.terrace);
	assert(!missing.length, JSON.stringify([missing.length, ...missing.slice(0, 3)]));
	console.log(`  ${count} spectator positions, ${lights.length} light banks, clear camera rays`);
}
for (const name of ["stumps", "gully-stumps", "sidelines"]) {
	const { groups, tris } = await load(base + "props/" + name + ".glb");
	if (name === "sidelines") {
		assert(tris < 9000);
		continue;
	}
	if (name === "gully-stumps") {
		const foot = groups.get("WicketBase");
		assert(foot);
		near(Math.min(...foot.parts.flatMap((p) => p.points.map((v) => v.y))), 0);
	}
	for (const n of ["Stump_1", "Stump_2", "Stump_3", "Bail_1", "Bail_2"]) {
		const g = groups.get(n);
		assert(g && g.parts.some((p) => p.material === "M_StumpLED"));
		if (n.startsWith("Bail")) continue;
		const p = g.parts.flatMap((part) => part.points);
		const [x, y, z] = g.node.getWorldTranslation();
		near(y, 0, 0.0001);
		near(z, 0, 0.0001);
		near(x, (Number(n.at(-1)) - 2) * 0.0955, 0.0001);
		near(Math.max(...p.map((v) => v.y)), 0.71, 0.0001);
		near(Math.min(...p.map((v) => v.y)), 0, 0.0001);
		// Measure the wood clear of the raised paint and string on the street set.
		const shaft = name === "gully-stumps" ? p.filter((v) => v.y < 0.065) : p;
		near(Math.max(...shaft.map((v) => v.x)) - x, 0.0188, 0.0001);
	}
}
console.log("Environment checks passed.");
