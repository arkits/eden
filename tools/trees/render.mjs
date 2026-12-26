// Offline contact sheets using the same decoder and PBR implementation as the game.
// This only accesses local files via a Playwright route. No server or visible windows.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const out = "tools/out/trees/";
const browser = await chromium.launch({
	headless: true,
	args: ["--enable-unsafe-swiftshader", "--disable-dev-shm-usage", "--renderer-process-limit=1"],
});
try {
	const page = await browser.newPage();
	page.on("console", (msg) => {
		if (msg.type() === "error") console.error(msg.text());
	});
	page.on("pageerror", console.error);
	await page.route("**/*", (route) => {
		const p = new URL(route.request().url()).pathname.slice(1);
		if (!p)
			return route.fulfill({
				contentType: "text/html",
				body: `<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>`,
			});
		if (!resolve(p).startsWith(`${process.cwd()}/`) || !existsSync(p)) return route.abort();
		return route.fulfill({ path: resolve(p) });
	});
	await page.goto("http://localhost/");
	await page.evaluate(async () => {
		const T = await import("three");
		const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
		const { MeshoptDecoder } = await import("three/addons/libs/meshopt_decoder.module.js");
		const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
		const trees = (await loader.loadAsync("tools/out/trees/trees.glb")).scene;
		trees.traverse((m) => {
			if (!m.isMesh) return;
			const mat = m.material;
			// Repack the vertex AO for a static still, no motion.
			const c = m.geometry.attributes.color;
			for (let j = 0; j < c.count; j++) c.setXYZ(j, c.getX(j), c.getX(j), c.getX(j));
			if (mat.name === "M_Leaves") {
				mat.onBeforeCompile = (shader) => {
					shader.fragmentShader = shader.fragmentShader
						.replace(
							"#include <normal_fragment_begin>",
							T.ShaderChunk.normal_fragment_begin.replace("normal *= faceDirection;", ""),
						)
						.replace("totalDiffuse + totalSpecular", "totalDiffuse + totalSpecular * 0.035");
				};
			}
		});
		const scene = new T.Scene(),
			renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
		const cam = new T.PerspectiveCamera(26, 1, 0.2, 650);
		const hemi = new T.HemisphereLight(0xdeeaff, 0x98916c, 1.83),
			sun = new T.DirectionalLight(new T.Color(1, 0.86, 0.68), 5.2);
		scene.background = new T.Color(0xdce2eb);
		scene.add(hemi, sun);
		const snap = (w, h, p, q, f) => {
			renderer.setSize(w, h);
			cam.aspect = w / h;
			cam.fov = f;
			cam.position.set(...p);
			cam.lookAt(...q);
			cam.updateProjectionMatrix();
			renderer.render(scene, cam);
			return renderer.domElement.toDataURL("image/jpeg", 0.964).split(",")[1];
		};
		window.species = (s, l, back, spin = 0, large = false) => {
			const m = trees.getObjectByName(`${s}_LOD${l}`);
			sun.position.set(0.59, 0.49, back ? -0.79 : 0.72);
			scene.add(m);
			m.rotation.y = spin;
			const broad = /banyan|neem|rain/.test(s);
			const url = snap(large ? 1400 : 540, large ? 1120 : 432, [0, 6, 45], [broad ? 0.9 : 0, 10, 0], broad ? 31 : 29);
			trees.add(m);
			return url;
		};
		let plants = [],
			arena;
		window.ground = async (city, stadium, rows, dir) => {
			if (arena) scene.remove(arena);
			arena = (await loader.loadAsync(stadium)).scene;
			scene.add(arena);
			const lawn = new T.Mesh(
				new T.CircleGeometry(80, 128).rotateX(-Math.PI / 2),
				new T.MeshStandardMaterial({ color: 0x58904b }),
			);
			arena.add(lawn);
			const night = city === "marine";
			scene.background = new T.Color(night ? 0x142438 : 0xdce2eb);
			scene.fog = new T.FogExp2(night ? 0x263651 : 0xf8efdd, night ? 0.0016 : 0.00117);
			sun.position.set(...dir);
			sun.intensity = night ? 1.8 : 5.2;
			hemi.intensity = night ? 1.15 : 1.83;
			plants = rows.map(({ s, p, k, yaw, tint }) => {
				const group = new T.Group();
				for (let l = 0; l < 3; l++) {
					const m = trees.getObjectByName(`${s}_LOD${l}`).clone();
					m.children[1].material = m.children[1].material.clone();
					m.children[1].material.onBeforeCompile = trees.getObjectByName(
						`${s}_LOD${l}`,
					).children[1].material.onBeforeCompile;
					m.children[1].material.color.setRGB(...tint);
					group.add(m);
				}
				group.position.set(...p);
				group.scale.setScalar(k);
				group.rotation.y = yaw;
				arena.add(group);
				return group;
			});
		};
		window.view = (p, q, f = 42) => {
			for (const m of plants) {
				const distance = (m.position.distanceTo(new T.Vector3(...p)) * f) / 42 / m.scale.y;
				m.children.forEach((lod, i) => {
					lod.visible = i === (distance < 84 ? 0 : distance < 163 ? 1 : 2);
				});
			}
			return snap(1500, 750, p, q, f);
		};
	});
	const save = (name, data) => writeFileSync(`${out + name}.jpg`, Buffer.from(data, "base64"));
	const args = process.argv.slice(2);
	const all = [
		"neem_A",
		"neem_B",
		"raintree_A",
		"raintree_B",
		"banyan_A",
		"banyan_B",
		"cypress",
		"ashoka",
		"datepalm",
		"coconut",
	];
	for (const s of all.filter((s) => !args.length || args.includes("species") || args.includes(s))) {
		for (const lod of [0, 1, 2])
			for (const back of [0, 1])
				save(`${s}_${lod}_${back}`, await page.evaluate((a) => window.species(...a), [s, lod, back]));
		console.log(s);
	}
	if (args.includes("detail")) {
		for (const s of all)
			for (const a of [0, 1, 2, 3])
				save(`${s}_spin${a}`, await page.evaluate((a) => window.species(...a), [s, 0, 0, (a * Math.PI) / 2, true]));
	}
	for (const city of ["shalimar", "marine"].filter((s) => !args.length || args.includes(s))) {
		const path = `public/models/stadiums/${city}/`,
			stage = `${out + city}/`;
		const { sun, cameras } = JSON.parse(readFileSync(`${path}stadium.json`));
		const rows = JSON.parse(readFileSync(`${stage}trees.json`));
		await page.evaluate(
			(args) => window.ground(...args),
			[city, `${existsSync(`${stage}stadium.glb`) ? stage : path}stadium.glb`, rows, sun],
		);
		const views = Object.entries(cameras).map(([name, p]) => [name, ...(name === "beauty" ? p : [p, [0, 4, 0]]), 43]);
		for (const [name, p] of Object.entries({
			north: [0, 20, -70],
			south: [0, 20, 70],
			east: [75, 8, 0],
			west: [-75, 8, 0],
			low: [0, 2, -30],
			field: [0, 1.7, 0],
		})) {
			views.push([name, p, name === "field" ? [0, 10, 125] : [p[0] * 2, 13, p[2] * 2], 53]);
		}
		for (let j = 0; j < 8; j++)
			views.push([
				`ring${j}`,
				[0, 1.7, 0],
				[125 * Math.sin((j * Math.PI) / 4), 12, 125 * Math.cos((j * Math.PI) / 4)],
				31,
			]);
		views.push(
			["top", [0, 325, -0.01], [0, 0, 0], 51],
			["end_mid", [0, 2, -30], [0, 12, 125], 14],
			["prom", [0, 6, 0], [90, 10, 0], 21],
		);
		for (const [name, ...params] of views) {
			save(`${city}/${name}`, await page.evaluate((a) => window.view(...a), params));
			console.log(city, name);
		}
	}
} finally {
	await browser.close();
}
