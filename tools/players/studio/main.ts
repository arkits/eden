// Players on the real ground under the real lights, posed on demand. Open /tools/players/studio/ on the dev server.
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/barlow-condensed/800.css";
import * as THREE from "three";
import { TEAMS, type TeamId } from "../../../src/data/teams.ts";
import { type TimeOfDay, VENUES, type VenueId } from "../../../src/data/venues.ts";
import { Arena } from "../../../src/physics/arena.ts";
import { loadPhysics } from "../../../src/physics/rapier.ts";
import { Loader } from "../../../src/render/assets.ts";
import { type BowlingDeliveryOptions, bowlingClip } from "../../../src/render/bowling.ts";
import { Field } from "../../../src/render/field.ts";
import { personalityOf } from "../../../src/render/personality.ts";
import { type Actor, type Costume, OFFICIALS, PlayerKit } from "../../../src/render/players.ts";
import { QUALITY, type QualityName } from "../../../src/render/quality.ts";
import { Stadium } from "../../../src/render/stadium.ts";

import { loadTurf } from "../../../src/render/textures.ts";
import { World } from "../../../src/render/world.ts";

const query = new URLSearchParams(location.search);
const venue = (query.get("venue") ?? "shalimar") as VenueId;
const time = (query.get("time") ?? VENUES[venue].time) as TimeOfDay;
const quality = QUALITY[(query.get("q") ?? "ultra") as QualityName];
const host = document.getElementById("host") as HTMLElement;

const renderer = new THREE.WebGLRenderer({
	antialias: false,
	powerPreference: "high-performance",
	preserveDrawingBuffer: true,
});
host.append(renderer.domElement);
await Promise.all([
	document.fonts.load('800 40px "Barlow Condensed"'),
	document.fonts.load('700 40px "Barlow Condensed"'),
]);
const loader = new Loader(renderer);
const world = new World(host, renderer, venue, quality, time);
const sides = [(query.get("team") ?? "ind") as TeamId, (query.get("opponent") ?? "pak") as TeamId] as const;
const flag = new THREE.Texture();
const [stadium, kit, turf] = await Promise.all([
	Stadium.load(loader, venue, quality, flag, sides, time),
	PlayerKit.load(loader, sides, quality, world.night),
	loadTurf(loader),
]);
const field = new Field(venue, quality, turf, stadium.boards, world.night);
world.light(stadium, field.group);
world.scene.add(stadium.group, field.group);
stadium.crowd.bake(renderer);
if (!world.night) {
	await loadPhysics();
	const arena = new Arena();
	for (const m of stadium.solids()) arena.addStand(m);
	const sun = new THREE.Vector3(...stadium.info.sun).normalize();
	const t = performance.now();
	stadium.crowd.shade((x, y, z) => arena.lit(x, y, z, sun));
	console.info("sun", performance.now() - t);
}

world.reflect(stadium);

const cast: Actor[] = [];
const frustum = new THREE.Frustum();
const m4 = new THREE.Matrix4();

const studio = {
	world,
	stadium,
	field,
	kit,
	cast,
	THREE,
	TEAMS,
	clear() {
		for (const a of cast) a.dispose();
		cast.length = 0;
	},
	/** Stand a player at a place in a clip. */
	put(
		costume: Costume,
		side: TeamId | "ump",
		index: number,
		clip: string,
		time: number,
		x = 0,
		z = 0,
		heading = 0,
		watch?: [number, number, number],
		delivery?: BowlingDeliveryOptions,
	) {
		const player = side === "ump" ? undefined : TEAMS[side].players[index];
		const a = kit.create(costume, side, player, side === "ump" ? (index ? OFFICIALS.leg : OFFICIALS.main) : undefined);
		if (costume === "batter") a.giveBat();
		world.scene.add(a.group);
		a.place(x, z, heading);
		a.play(clip, { fade: 0, travel: false, from: time, delivery });
		if (watch) a.watch = new THREE.Vector3(...watch);
		cast.push(a);
		for (let i = 0; i < 40; i++) {
			a.time = Math.max(0, time - (40 - i) / 60);
			if (i === 39) a.time = Math.max(0, time - 1 / 60);
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
		}
		return a;
	},
	/** Everybody who bowls for the two sides, with the clip they bowl with. */
	bowlers: () =>
		sides.flatMap((id) =>
			TEAMS[id].players.flatMap((p, index) =>
				p.bowl
					? [{ team: id, index, bowl: p.bowl, clip: bowlingClip(p.bowl.style, personalityOf(p).armSlot) as string }]
					: [],
			),
		),
	/** Stand a bowler at a moment of their stock ball. */
	bowler(who: { team: TeamId; index: number; clip: string }, time: number, x = 0, z = 0, heading = 0) {
		const { style, pace } = TEAMS[who.team].players[who.index].bowl as NonNullable<
			(typeof TEAMS)["ind"]["players"][number]["bowl"]
		>;
		const stock: BowlingDeliveryOptions = { style, variation: "stock", length: "good", effort: 0.5, pace };
		return studio.put("fielder", who.team, who.index, who.clip, time, x, z, heading, undefined, stock);
	},
	/** The moments that make a bowling action, found from when the boots are on the grass. */
	moments(clip: string): [string, number][] {
		const names = kit.rig.names as string[];
		const release = kit.info[clip].events.release as number;
		const a = studio.put("fielder", sides[0], 8, clip, 0);
		const height = (t: number, side: string) => {
			a.time = t;
			a.update(0);
			a.group.updateMatrixWorld(true);
			return a.bones[names.indexOf(`toe_${side}`)].getWorldPosition(new THREE.Vector3()).y;
		};
		const lands = (side: string, before: number) => {
			let t = before;
			while (t > 0 && height(t, side) > 0.05) t -= 1 / 60;
			while (t > 0 && height(t, side) <= 0.05) t -= 1 / 60;
			return t + 1 / 60;
		};
		const front = lands("L", release);
		const back = lands("R", front);
		return [
			["gather", back - 0.13],
			["back foot", back],
			["front foot", front],
			["release", release],
			["+0.12", release + 0.12],
			["+0.35", release + 0.35],
		];
	},
	view(eye: [number, number, number], look: [number, number, number], fov = 30, dof = false) {
		const { camera } = world;
		camera.position.set(...eye);
		camera.fov = fov;
		camera.lookAt(...look);
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		world.setFocus(look[0], look[2], 5);
		world.setDof(dof ? new THREE.Vector3(...look) : undefined);
	},
	draw() {
		const { camera } = world;
		frustum.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
		for (const a of cast) a.cull(camera, frustum, quality);
		stadium.frame(camera, renderer.domElement.height, false);
		field.update(1, camera, renderer);
		world.render(1 / 60);
	},
};
declare global {
	interface Window {
		studio: typeof studio;
	}
}
window.studio = studio;
document.title = "ready";
if (query.has("live")) {
	const clock = new THREE.Clock();
	const clip = query.get("clip") ?? Object.keys(kit.info)[0];
	const a = studio.put(
		(query.get("as") ?? "fielder") as Costume,
		sides[0],
		Number(query.get("n") ?? 0),
		clip as string,
		0,
	);
	studio.view([2.6, 1.5, 3.4], [0, 1, 0], 34);
	renderer.setAnimationLoop(() => {
		const dt = Math.min(clock.getDelta(), 0.05);
		if (a.done) {
			a.place(0, 0, 0);
			a.play(clip as string, { fade: 0 });
		}
		a.update(dt);
		studio.draw();
	});
}
