import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { TEAMS } from "../src/data/teams.ts";
import { type ClipInfo, Inertia, mirror, Pose, rigOf, rootAt, twistAbout } from "../src/render/motion.ts";

const bones = (
	JSON.parse(readFileSync("tools/players/rig.json", "utf8")) as { bones: { name: string; pos: number[] }[] }
).bones.map((b) => {
	const o = new THREE.Object3D();
	o.name = b.name;
	o.position.fromArray(b.pos);
	return o;
});
const rig = rigOf(bones);
const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<string, ClipInfo>;

function posed(f: (bone: number) => THREE.Euler) {
	const p = new Pose(rig.names.length);
	for (let b = 0; b < rig.names.length; b++) new THREE.Quaternion().setFromEuler(f(b)).toArray(p.q, b * 4);
	p.hips.set([0.2, 1, 0.1]);
	return p;
}

describe("poses", () => {
	it("mirrors a pose on to the other side and back", () => {
		const p = posed((b) => new THREE.Euler(b * 0.02, b * 0.013, -b * 0.017));
		const was = p.q.slice();
		mirror(p, rig);
		expect(p.hips[0]).toBeCloseTo(-0.2);
		const l = rig.names.indexOf("forearm_L") * 4;
		const r = rig.names.indexOf("forearm_R") * 4;
		expect(p.q[l]).toBeCloseTo(was[r] as number);
		expect(p.q[l + 1]).toBeCloseTo(-(was[r + 1] as number));
		mirror(p, rig);
		p.q.forEach((v, i) => {
			expect(v).toBeCloseTo(was[i] as number, 5);
		});
	});

	it("carries on from the old pose when the clip changes, then settles on the new one", () => {
		const inertia = new Inertia(rig.names.length);
		const dt = 1 / 60;
		const angle = (p: Pose) => twistAbout(p.q, 4, new THREE.Vector3(1, 0, 0));
		let last = 0;
		for (let k = 0; k < 10; k++) {
			const p = posed(() => new THREE.Euler(k * 0.02, 0, 0));
			inertia.apply(p, dt);
			last = angle(p);
		}
		inertia.begin(0.3);
		let biggest = 0;
		for (let k = 0; k < 40; k++) {
			const p = posed(() => new THREE.Euler(-0.8, 0, 0));
			inertia.apply(p, dt);
			biggest = Math.max(biggest, Math.abs(angle(p) - last));
			last = angle(p);
		}
		expect(biggest).toBeLessThan(0.16);
		expect(last).toBeCloseTo(-0.8, 3);
	});
});

describe("clips", () => {
	it("covers every movement the game asks for", () => {
		const source = ["game/director.ts", "game/liveplay.ts", "game/stage.ts", "render/players.ts"]
			.map((f) => readFileSync(`src/${f}`, "utf8"))
			.join("\n");
		const asked = [...source.matchAll(/play\((?:[^"()]*\? )?"(\w+)"(?: : "(\w+)")?/g)].flatMap((m) => [m[1], m[2]]);
		const shots = [...readFileSync("src/sim/batting.ts", "utf8").matchAll(/^\t(\w+): \{ x: \[/gm)].map((m) => m[1]);
		for (const n of [...asked, ...shots]) if (n) expect(clips, n).toHaveProperty(n);
	});

	it("marks the moments the ball meets a hand or bat", () => {
		const event = (n: string, e: string, point: string) => {
			const c = clips[n] as ClipInfo;
			expect(c.events[e], n).toBeGreaterThan(0.1);
			expect(c.events[e], n).toBeLessThan(c.duration);
			expect(c[point as "grabPoint"], n).toHaveLength(3);
		};
		for (const n of Object.keys(clips)) {
			if (/^(drive|cut|pull|hook|sweep|flick|loft|slog|defend|late_cut|leave)/.test(n))
				event(n, "contact", "contactPoint");
			if (/^(bowl_fast|bowl_spin|throw)/.test(n)) event(n, "release", "releasePoint");
			if (/^(dive|catch|pickup|slide_stop|keep_take)/.test(n)) event(n, "grab", "grabPoint");
			if (n === "bat_punch") event(n, "touch", "touchPoint");
		}
	});

	it("keeps loops on the spot and records how far the others travel", () => {
		for (const [n, c] of Object.entries(clips)) {
			const end = rootAt(c, c.duration);
			if (c.loop && !c.speed) expect(end.length(), n).toBeLessThan(0.01);
			if (c.speed) expect(c.speed, n).toBeGreaterThan(0.9);
			expect(Math.hypot(end.x, end.z), n).toBeLessThan(13);
		}
	});
});

it("gives every player a face", () => {
	const heads = JSON.parse(readFileSync("public/models/players/heads.json", "utf8")) as Record<string, unknown>;
	for (const t of Object.values(TEAMS)) for (const p of t.players) expect(heads).toHaveProperty(p.head);
});
