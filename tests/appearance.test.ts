import { readFileSync } from "node:fs";
import * as THREE from "three";
import { expect, it } from "vitest";
import packs from "../src/data/head-packs.json";
import { TEAMS } from "../src/data/teams.ts";
import { BUILDS, bodySculpt, faceSculpt, fullFace, heavyBuild, sculpt } from "../src/render/build.ts";
import { matchFaces } from "../src/render/faces.ts";
import { equipment } from "../src/render/players.ts";
import { lineBed } from "../src/render/shading.ts";

it("keeps the umpire's extra weight clear of his boots and collar without changing the shared mesh", () => {
	const g = new THREE.BufferGeometry();
	const rest = new THREE.Float32BufferAttribute([0, 1.1, 0.13, 0.16, 1.04, 0, 0.08, 1.51, 0.05, 0.15, 0.3, 0], 3);
	g.setAttribute("position", rest);
	g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 1], 3));
	sculpt(g, heavyBuild);
	const p = g.getAttribute("position");
	expect(p.getZ(0)).toBeGreaterThan(0.179);
	expect(p.getX(1)).toBeGreaterThan(0.19);
	expect(rest.getZ(0)).toBeCloseTo(0.13);
	expect(Array.from(p.array).slice(6)).toEqual(Array.from(rest.array).slice(6));
});

it("fills out the official’s cheeks and neck while keeping the eyes and hat in place", () => {
	expect(fullFace(new THREE.Vector3(0.055, 1.62, 0.11)).x).toBeGreaterThan(0.063);
	expect(fullFace(new THREE.Vector3(0.05, 1.56, 0.035)).x).toBeGreaterThan(0.056);
	for (const point of [new THREE.Vector3(0.031, 1.693, 0.118), new THREE.Vector3(0, 1.78, 0.04)]) {
		expect(fullFace(point.clone())).toEqual(point);
	}
});

it("packs every fielding combination at each distance and keeps batting and keeper protection", () => {
	const bytes = readFileSync("public/models/players/gear.glb");
	const gltf = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
	const names = new Set(gltf.nodes.map((n: { name: string }) => n.name));
	for (const team of Object.values(TEAMS)) {
		const seen = new Set<string>();
		for (const p of team.players) {
			const { headwear, clothes } = equipment(p.role === "wk" ? "keeper" : "fielder", p);
			if (p.role === "wk")
				expect(clothes).toEqual(
					expect.arrayContaining(["KeeperGlove_L", "KeeperGlove_R", "KeeperPad_L", "KeeperPad_R"]),
				);
			for (const name of [...headwear, ...clothes]) {
				seen.add(name);
				for (const suffix of ["", "_LOD1", "_LOD2"]) expect(names.has(name + suffix)).toBe(true);
			}
			expect(equipment("batter", p)).toEqual({
				headwear: ["Helmet"],
				clothes: ["Shoes", "Pad_L", "Pad_R", "Glove_L", "Glove_R"],
			});
		}
		expect([...seen]).toEqual(expect.arrayContaining(["Sun_Hat", "Cap", "Sunglasses", "Towel"]));
	}
});

it("gives each XI distinct faces and ships a scalp texture for every bald player", () => {
	for (const team of Object.values(TEAMS)) {
		const faces = new Set<string>();
		for (const p of team.players) {
			expect(p.complexion).toMatch(/^#[a-f0-9]{6}$/);
			faces.add(p.head);
			if (p.details.includes("bald")) {
				const map = readFileSync(`public/models/players/shaved_${p.head}.webp`);
				expect(map.toString("ascii", 8, 12)).toBe("WEBP");
			}
		}
		expect(faces.size).toBe(team.players.length);
	}
});

it("keeps 22 distinct faces for every pairing, including when the teams swap ends", () => {
	const teams = Object.values(TEAMS);
	for (const [i, a] of teams.entries()) {
		for (const b of teams.slice(i + 1)) {
			const players = [...a.players, ...b.players];
			const before = players.map((p) => p.head);
			const faces = matchFaces(players);
			expect(new Set(players.map((p) => faces.get(p.id))).size, `${a.id} vs ${b.id}`).toBe(22);
			expect(faces.size).toBe(22);
			expect(faces).toEqual(matchFaces([...b.players, ...a.players]));
			expect(players.map((p) => p.head)).toEqual(before);
			for (const p of players) {
				const head = faces.get(p.id);
				expect(head).toBeDefined();
				expect(head).not.toBe("H");
				if (p.details.includes("bald")) expect(["A", "E", "G"]).toContain(head);
			}
		}
	}
});

it("ships all three animated meshes for each of the 25 playable heads", () => {
	const used = new Set(Object.values(TEAMS).flatMap((team) => team.players.map((p) => p.head)));
	expect(used.size).toBe(25);
	expect(new Set(Object.values(packs).join(""))).toEqual(new Set([...used, "H"]));
	const models = Object.keys(packs).flatMap((file) => {
		const bytes = readFileSync(`public/models/players/${file}.glb`);
		return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12))).meshes;
	});
	for (const letter of used) {
		for (const suffix of ["", "_LOD1", "_LOD2"]) {
			const name = `Head_${letter}${suffix}`;
			const hits = models.filter((mesh) => mesh.name === name);
			expect(hits, name).toHaveLength(1);
			expect(hits[0].extras.targetNames).toEqual(["blink", "jawOpen", "smile", "effort", "hat"]);
		}
	}
});

it("gives every XI all six builds and avoids repeats among the first six", () => {
	for (const { players } of Object.values(TEAMS)) {
		const builds = new Set(players.slice(0, 6).map((p) => p.build));
		expect(builds).toEqual(new Set(Object.keys(BUILDS)));
		expect(builds.size).toBe(6);
	}
});

it("keeps the broad cheek sculpt inside the ear line on already wide faces", () => {
	const broaden = faceSculpt("broad");
	const cheek = new THREE.Vector3(0.06, 1.64, 0.11);
	const edge = new THREE.Vector3(0.083, 1.64, 0.11);
	expect(broaden?.(cheek).x).toBeGreaterThan(0.063);
	expect(broaden?.(edge).x).toBeCloseTo(0.083, 5);
});

it("varies chest, waist and limb proportions without moving the collar, belt, gloves or pads", () => {
	const section = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
	const powerful = bodySculpt("powerful");
	const stocky = bodySculpt("stocky");
	const wiry = bodySculpt("wiry");
	expect(powerful(section(0.15, 1.36, 0)).x - wiry(section(0.15, 1.36, 0)).x).toBeGreaterThan(0.025);
	expect(stocky(section(0.14, 1.15, 0)).x - powerful(section(0.14, 1.15, 0)).x).toBeGreaterThan(0.025);
	expect(powerful(section(0.3, 1.34, 0.07)).z).toBeGreaterThan(0.077);
	expect(powerful(section(0.2, 0.8, 0)).x).toBeGreaterThan(0.208);
	for (const { build } of TEAMS.ind.players) {
		const cut = bodySculpt(build);
		for (const v of [
			section(0.08, 1.51, 0.04),
			section(0.16, 1.01, 0),
			section(0.51, 1.116, 0.21),
			section(0.16, 0.59, 0.1),
		]) {
			expect(cut(v.clone())).toEqual(v);
		}
	}
});

it("lines the bed of a pad with the team's colour, and moves nothing else on the sheet", () => {
	const at = (x: number, y: number) => [x / 2048, y / 2048];
	const uv = new THREE.Float32BufferAttribute([at(598, 1898), at(792, 2040), at(100, 700), at(1700, 100)].flat(), 2);
	const before = Array.from(uv.array);
	lineBed(uv);
	const after = Array.from(uv.array);
	for (const i of [0, 2]) {
		const [x, y] = [(after[i] as number) * 2048, (after[i + 1] as number) * 2048];
		expect(x > 912 && x < 1340 && y > 0 && y < 1350).toBe(true);
	}
	expect(after.slice(4)).toEqual(before.slice(4));
	// The left and right pads share their places on the sheet, so it may run twice.
	lineBed(uv);
	expect(Array.from(uv.array)).toEqual(after);
});

it("keeps the sleeve close to the shoulder on every build, so that it does not balloon as the arm reaches forwards", () => {
	for (const build of Object.keys(BUILDS) as (keyof typeof BUILDS)[]) {
		const cut = bodySculpt(build);
		// Points on the widest part of the sleeve, 8 cm out from the bone as it was cut.
		for (const along of [0.03, 0.06, 0.09]) {
			const v = cut(new THREE.Vector3(0.204 + along * 0.661 + 0.06, 1.438 - along * 0.75 + 0.0529, 0.017));
			const out = (v.x - 0.204) * 0.75 + (v.y - 1.438) * 0.661;
			expect(out, `${build} ${along}`).toBeLessThan(0.078);
			expect(out, `${build} ${along}`).toBeGreaterThan(0.058);
		}
	}
});
