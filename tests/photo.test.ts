import { readFileSync } from "node:fs";
import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { ahead, circle, face, fly, frameIn, stand, turned } from "../src/game/freecam.ts";
import { changeSides, firstScene, type Lens, playerOf, readScene, writeScene } from "../src/game/scene.ts";
import { Arms, type ClipInfo, Legs, Motion, type Pose, rigOf } from "../src/render/motion.ts";
import { type Asked, PARTS, Poser, SLIDERS, type Sliders, twin } from "../src/render/posing.ts";

const bytes = readFileSync("public/models/players/anims.glb");
const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(new Uint8Array(bytes).buffer, "");
const info = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<string, ClipInfo>;
const names = (JSON.parse(readFileSync("tools/players/rig.json", "utf8")) as { bones: { name: string }[] }).bones.map(
	(b) => b.name,
);
const bones = names.map((name) => gltf.scene.getObjectByName(name) as THREE.Bone);
const rig = rigOf(bones);
const kit = {
	rig,
	info,
	arms: new Arms(rig),
	legs: new Legs(rig),
	motions: new Map(gltf.animations.map((c) => [c.name, new Motion(c, rig)])),
};
const poser = new Poser(kit, bones);

const ask = (sliders: Sliders, o: Partial<Asked> = {}): Asked => ({
	clip: "ready",
	time: 0,
	flip: false,
	lefty: false,
	bat: false,
	grip: false,
	ground: false,
	sliders,
	...o,
});
/** Where a bone is, in the player's own space. X is their left, Y up and Z ahead. */
function where(p: Pose) {
	const at = poser.read(p).map((v) => v.clone());
	return (name: string) => at[names.indexOf(name)] as THREE.Vector3;
}
const posed = (sliders: Sliders, o?: Partial<Asked>) => where(poser.pose(ask(sliders, o)));

describe("poses made by hand", () => {
	it("leaves the clip alone with every slider at 0", () => {
		for (const clip of ["ready", "drive_cover", "bowl_fast", "bat_stance", ""]) {
			const o = ask({ "arm_L.elbow": 0 }, { clip, time: 0.4, bat: clip === "bat_stance" });
			expect([...poser.pose(o).q]).toEqual([...poser.base(o).q]);
			expect([...poser.pose(o).hips]).toEqual([...poser.base(o).hips]);
		}
	});

	it("turns the joints the way the sliders say, on either side", () => {
		const still = posed({}, { clip: "" });
		const by = (name: string, bone: string) => {
			const to = posed({ [name]: 30 }, { clip: "" });
			return to(bone).clone().sub(still(bone));
		};
		for (const [s, left] of [
			["L", 1],
			["R", -1],
		] as const) {
			expect(by(`arm_${s}.lift`, `hand_${s}`).y).toBeGreaterThan(0.1);
			expect(by(`arm_${s}.swing`, `hand_${s}`).z).toBeGreaterThan(0.1);
			expect(by(`arm_${s}.shrug`, `upperarm_${s}`).y).toBeGreaterThan(0.02);
			expect(by(`arm_${s}.reach`, `upperarm_${s}`).z).toBeGreaterThan(0.02);
			expect(by(`leg_${s}.out`, `foot_${s}`).x * left).toBeGreaterThan(0.2);
			expect(by(`leg_${s}.swing`, `foot_${s}`).z).toBeGreaterThan(0.2);
			expect(by(`leg_${s}.knee`, `foot_${s}`).z).toBeLessThan(-0.1);
			expect(by(`foot_${s}.point`, `toe_${s}`).y).toBeLessThan(-0.02);
			expect(by(`foot_${s}.turn`, `toe_${s}`).x * left).toBeGreaterThan(0.02);
		}
		expect(by("torso.bend", "head").z).toBeGreaterThan(0.1);
		expect(by("torso.side", "head").x).toBeGreaterThan(0.1);
		expect(by("torso.turn", "upperarm_L").z).toBeLessThan(-0.03);
		expect(by("body.lean", "head").z).toBeGreaterThan(0.1);
		expect(by("head.nod", "eye_L").y).toBeLessThan(-0.01);
		expect(by("head.turn", "eye_L").x).toBeGreaterThan(0.01);
	});

	it("folds the elbows forward and closes the fingers into the palm", () => {
		for (const s of ["L", "R"]) {
			const [open, bent] = [posed({}, { clip: "" }), posed({ [`arm_${s}.elbow`]: 60 }, { clip: "" })];
			const apart = (at: typeof open, a: string, b: string) => at(`${a}_${s}`).distanceTo(at(`${b}_${s}`));
			expect(apart(bent, "upperarm", "hand")).toBeLessThan(apart(open, "upperarm", "hand") - 0.05);
			const shut = posed({ [`hand_${s}.fingers`]: 70 }, { clip: "" });
			expect(apart(shut, "hand", "middle_03")).toBeLessThan(apart(open, "hand", "middle_03") - 0.02);
			const thumb = posed({ [`hand_${s}.thumb`]: 60 }, { clip: "" });
			expect(apart(thumb, "thumb_03", "middle_01")).toBeLessThan(apart(open, "thumb_03", "middle_01"));
			const wide = posed({ [`hand_${s}.spread`]: 20 }, { clip: "" });
			expect(apart(wide, "index_03", "pinky_03")).toBeGreaterThan(apart(open, "index_03", "pinky_03") + 0.01);
		}
	});

	it("does the same on both sides of the body, in a mirror", () => {
		for (const part of PARTS.filter((p) => p.sided))
			for (const { id, unit } of part.sliders) {
				const name = `${part.id}_L.${id}`;
				const by = unit === "m" ? 0.2 : 25;
				expect(SLIDERS.has(twin(name))).toBe(true);
				const [a, b] = [posed({ [name]: by }, { clip: "" }), posed({ [twin(name)]: by }, { clip: "" })];
				for (const bone of ["hand", "middle_03", "thumb_03", "index_03", "foot", "toe"]) {
					const [l, r] = [a(`${bone}_L`), b(`${bone}_R`)];
					expect(Math.hypot(l.x + r.x, l.y - r.y, l.z - r.z), `${name} ${bone}`).toBeLessThan(0.004);
				}
			}
	});

	it("moves a hand or a foot by just as far as it is told, still turned as it was", () => {
		const o = { clip: "drive_cover", time: 0.4 };
		const [from, to] = [posed({}, o), posed({ "arm_L.up": 0.1, "leg_R.up": 0.15, "leg_R.side": 0.05 }, o)];
		expect(to("hand_L").clone().sub(from("hand_L")).y).toBeCloseTo(0.1, 2);
		const foot = to("foot_R").clone().sub(from("foot_R"));
		expect(foot.y).toBeCloseTo(0.15, 2);
		expect(foot.x).toBeCloseTo(-0.05, 2);
		const toes = (at: typeof to) => at("toe_R").clone().sub(at("foot_R"));
		expect(toes(to).distanceTo(toes(from))).toBeLessThan(1e-4);
	});

	it("keeps whatever is lowest on the ground, and both hands on the bat", () => {
		const o = { clip: "bat_stance", ground: true, bat: true, grip: true };
		const low = poser.lowest(poser.pose(ask({}, o)));
		const far = { "leg_L.swing": 60, "leg_L.knee": 90, "leg_R.knee": 100, "body.lean": 30, "arm_L.up": 0.2 };
		const p = poser.pose(ask(far, o));
		expect(poser.lowest(p)).toBeCloseTo(low, 4);
		const [was, is] = [posed({}, o), where(p)];
		const apart = (at: typeof is) => at("hand_L").distanceTo(at("hand_R"));
		expect(Math.abs(apart(is) - apart(was))).toBeLessThan(0.03);
	});
});

describe("scene files", () => {
	const doc = firstScene("lords", "day", ["eng", "aus"]);

	it("reads back what it wrote, and leaves out what is only for reading", () => {
		const text = writeScene(doc, { about: ["words"], resolved: { people: [] } });
		expect(readScene(text)).toEqual(readScene(writeScene(doc)));
		expect(readScene(text)).toEqual(doc);
	});

	it("starts with people from the two sides, each in their own part", () => {
		const { people } = firstScene("gully", "night", ["ind", "pak"]);
		expect(people.map((p) => p.costume)).toEqual(["batter", "fielder", "keeper"]);
		expect(people.map((p) => playerOf(p.who)?.side)).toEqual(["ind", "pak", "pak"]);
	});

	it("puts right whatever makes no sense", () => {
		const odd = readScene(
			JSON.stringify({
				format: "eden-scene",
				venue: "the moon",
				sides: ["ind", "ind"],
				people: [
					{
						who: "ind-1",
						x: "left",
						z: 1e9,
						heading: 540,
						sliders: { "arm_L.elbow": 45, "tail.wag": 3, "head.nod": null },
					},
					{ who: "nobody" },
					{ who: "umpire", costume: "batter" },
				],
				ball: { where: "hand", by: 40 },
				camera: { fov: 0, follow: 12, shape: "round" },
			}),
		);
		expect(odd.sides).toEqual(["ind", "aus"]);
		expect(odd.people.map((p) => p.who)).toEqual(["ind-1", "umpire"]);
		expect(odd.people[0]).toMatchObject({ x: 0, z: 200, sliders: { "arm_L.elbow": 45 } });
		expect(Math.abs(odd.people[0]?.heading as number)).toBeCloseTo(180);
		expect(odd.people[1]?.costume).toBe("umpire");
		expect(odd.ball.by).toBe(1);
		expect(odd.camera).toMatchObject({ fov: 2, follow: 1, shape: "16:9" });
	});

	it("says so when a file is not a scene", () => {
		expect(() => readScene("not json")).toThrow("could not be read");
		expect(() => readScene("[]")).toThrow("not a photo mode scene");
		expect(() => readScene('{"format":"eden-scene","version":2}')).toThrow("newer version");
	});

	it("hands places over to the new team when the sides change", () => {
		const next = structuredClone(doc);
		changeSides(next, ["eng", "nz"]);
		expect(next.people.map((p) => playerOf(p.who)?.side)).toEqual(["eng", "nz", "nz"]);
		expect(next.people[2]?.who.split("-")[1]).toBe(doc.people[2]?.who.split("-")[1]);
	});
});

describe("the free camera", () => {
	const lens = (o: Partial<Lens> = {}): Lens => ({ ...firstScene("mcg", "day", ["ind", "aus"]).camera, ...o });
	const at = (l: Lens) => new THREE.Vector3(l.x, l.y, l.z);

	it("looks along +Z at a heading of 0, and flies the way it looks", () => {
		const l = lens({ x: 0, y: 2, z: 0, heading: 0, tilt: 0 });
		expect(ahead(l).z).toBeCloseTo(1);
		fly(l, 0, 0, 3);
		expect(at(l).distanceTo(new THREE.Vector3(0, 2, 3))).toBeLessThan(1e-6);
		// Right of the picture is -X from there.
		fly(l, 1, 0, 0);
		expect(l.x).toBeCloseTo(-1);
	});

	it("goes round a player without moving them in the picture", () => {
		const l = lens();
		const spot = new THREE.Vector3(0.3, 1.2, 8);
		const seen = () => spot.clone().sub(at(l)).applyQuaternion(turned(l).invert());
		const before = seen();
		circle(l, spot, 40, -10);
		expect(seen().distanceTo(before)).toBeLessThan(1e-6);
	});

	it("never goes under the ground", () => {
		const l = lens({ y: 0.5 });
		fly(l, 0, -5, 0);
		expect(l.y).toBeGreaterThan(0);
		circle(l, new THREE.Vector3(0, 1, 8), 0, 60);
		expect(l.y).toBeGreaterThan(0);
	});

	it("turns to a point, and stands in front of it", () => {
		const l = lens();
		const spot = new THREE.Vector3(-3, 1, 20);
		face(l, spot);
		expect(ahead(l).angleTo(spot.clone().sub(at(l)))).toBeLessThan(1e-6);
		stand(l, spot, 90, 4);
		expect(at(l).distanceTo(new THREE.Vector3(1, 1, 20))).toBeLessThan(1e-6);
	});

	it("fits the largest frame of a shape in the window", () => {
		expect(frameIn(1600, 900, 1)).toEqual({ width: 900, height: 900 });
		expect(frameIn(900, 1600, 1.5)).toEqual({ width: 900, height: 600 });
		expect(frameIn(1600, 900)).toEqual({ width: 1600, height: 900 });
	});
});
