import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { TEAMS } from "../src/data/teams.ts";
import { DIFFICULTY } from "../src/sim/ai.ts";
import { ropeRatio } from "../src/sim/ballistics.ts";
import { keeperSpot, placeField } from "../src/sim/field.ts";
import { dropChance, fumbleChance, makeFielders, Play, type PlayEvent } from "../src/sim/play.ts";

/** Where the first chance goes for a ball struck from the crease with the keeper up to the stumps. */
function first(vx: number, vy: number, vz: number, seed = 1) {
	const players = TEAMS.ind.players;
	const bowler = players.find((p) => p.bowl?.style === "legspin");
	const fielders = makeFielders(
		players,
		bowler?.id as string,
		placeField("balanced", 5, 1),
		keeperSpot(true, 1) as { x: number; z: number; name: string },
	);
	const play = new Play({
		rng: new Rng(seed),
		from: { x: -0.2, y: 0.5, z: 8.7 },
		v: { x: vx, y: vy, z: vz },
		fielders,
		autoRun: undefined,
	});
	return { role: play.interceptor?.role, at: play.interceptAt ?? 99 };
}

test("a keeper up at the stumps cannot dive for a ball already past them", () => {
	// Late cuts and glances, wide of the gloves in less than a tenth of a second.
	for (const [x, y, z] of [
		[-13.3, -1.1, 17.6],
		[11.6, -1.1, 12.5],
		[-9.1, 0.7, 20],
	] as const) {
		const f = first(x, y, z);
		expect(f.role === "keeper" && f.at < 0.2, `${x}, ${y}, ${z}`).toBe(false);
	}
});

test("but still gets a thin edge into the gloves", () => {
	const f = first(2.6, 1.5, 21);
	expect(f.role).toBe("keeper");
	expect(f.at).toBeLessThan(0.2);
});

/** Play out a struck ball. `slips` far above 1 all but guarantees a mistake. */
function playOut(v: { x: number; y: number; z: number }, seed: number, slips: number, dt = 1 / 120) {
	const players = TEAMS.ind.players;
	const bowler = players.find((p) => p.bowl?.style === "legspin")?.id as string;
	const fielders = makeFielders(players, bowler, placeField("balanced", 5, 1), keeperSpot(true, 1));
	const play = new Play({ rng: new Rng(seed), from: { x: -0.2, y: 0.5, z: 8.7 }, v, fielders, slips, autoRun: 0.3 });
	const events: (PlayEvent & { y: number })[] = [];
	while (!play.dead) {
		play.update(dt);
		for (const e of play.drain()) events.push({ ...e, y: play.ball.p.y });
	}
	return { play, events };
}
const SKIER = { x: 14.49, y: 9.67, z: -7.1 };
const GROUNDED = { x: 10.31, y: 1.64, z: -7.37 };

test("opponents are clumsiest on easy, and the player's own side on hard", () => {
	const { easy, medium, hard } = DIFFICULTY;
	for (const odds of [
		(slips: number) => dropChance(80, { dive: false, t: 2, speed: 18 }, slips),
		(slips: number) => dropChance(80, { dive: true, t: 0.5, speed: 30 }, slips),
		(slips: number) => fumbleChance(80, { dive: false, speed: 15 }, slips),
	]) {
		expect(odds(easy.slips.theirs)).toBeGreaterThan(odds(medium.slips.theirs));
		expect(odds(medium.slips.theirs)).toBeGreaterThan(odds(hard.slips.theirs));
		expect(odds(easy.slips.ours)).toBeLessThan(odds(medium.slips.ours));
		expect(odds(medium.slips.ours)).toBeLessThan(odds(hard.slips.ours));
		expect(odds(0)).toBe(0);
		expect(odds(1e9)).toBeLessThanOrEqual(1);
	}
});

test("harder chances and weaker fielders spill more", () => {
	const easy = { dive: false, t: 2, speed: 18 };
	expect(dropChance(95, easy)).toBeLessThan(dropChance(60, easy));
	expect(dropChance(80, easy)).toBeLessThan(dropChance(80, { ...easy, dive: true }));
	expect(dropChance(80, easy)).toBeLessThan(dropChance(80, { ...easy, t: 0.4 }));
	expect(dropChance(80, easy)).toBeLessThan(dropChance(80, { ...easy, speed: 34 }));
	expect(fumbleChance(80, { dive: false, speed: 1 })).toBeLessThan(fumbleChance(80, { dive: false, speed: 20 }));
});

test("a dropped catch is not out, and nobody takes it before it lands", () => {
	let drops = 0;
	for (let seed = 1; seed <= 30; seed++) {
		const { play, events } = playOut(SKIER, seed, 1e9);
		const at = events.findIndex((e) => e.type === "drop");
		if (at < 0) continue;
		drops++;
		expect(play.caught, `seed ${seed}`).toBeUndefined();
		const next = events.slice(at + 1).filter((e) => e.type === "bounce" || e.type === "grab");
		// Down on the grass, whether it bounces first or is gathered as it lands.
		expect(next[0]?.y, `seed ${seed}`).toBeLessThan(0.1);
	}
	expect(drops).toBeGreaterThan(20);
});

test("a juggled catch can still be held at the second attempt", () => {
	let held = 0;
	for (let seed = 1; seed <= 60; seed++) {
		const { play, events } = playOut(SKIER, seed, 6);
		const juggle = events.find((e) => e.type === "fumble" && e.how === "juggle");
		if (!juggle || !play.caught) continue;
		held++;
		expect(events.filter((e) => e.type === "bounce")).toHaveLength(0);
	}
	expect(held).toBeGreaterThan(0);
});

test("a fumble on the ground costs time, not the wicket", () => {
	const at = (slips: number) => {
		const { play, events } = playOut(GROUNDED, 3, slips);
		expect(play.caught).toBeUndefined();
		expect(events.some((e) => e.type === "fumble")).toBe(slips > 0);
		return play.t;
	};
	expect(at(1e9)).toBeGreaterThan(at(0));
});

test("the ball always comes back, however badly it is fielded or wherever it stops", () => {
	const rng = new Rng(7);
	for (let k = 0; k < 400; k++) {
		const [angle, pace] = [rng.range(0, Math.PI * 2), rng.range(4, 34)];
		const v = { x: Math.sin(angle) * pace, y: rng.range(-1, 18), z: Math.cos(angle) * pace };
		const { play } = playOut(v, k, k % 2 ? 6 : 0);
		expect(play.t, JSON.stringify(v)).toBeLessThan(20);
	}
}, 60_000);

/** High hits that come down on the boundary, where a rider has to run out to them. */
function* toTheRope(tries: number) {
	const rng = new Rng(21);
	for (let k = 0; k < tries; k++) {
		const [angle, pace] = [rng.range(-1.9, -1), rng.range(24, 27)];
		// Struck flatter the harder it is hit, to land about the same distance away.
		const up = 19.3 - (pace - 25) * 0.8 - (angle + 1.45) * -1.6 + rng.range(-0.5, 0.5);
		yield { seed: k, v: { x: Math.sin(angle) * pace, y: up, z: -Math.cos(angle) * pace } };
	}
}

test("a catch on the rope is lobbed up before the feet go over, and only counts back inside", () => {
	const seen = { catches: 0, lobs: 0, relays: 0, dropped: 0 };
	for (const { v, seed } of toTheRope(500)) {
		const players = TEAMS.ind.players;
		const fielders = makeFielders(players, "ind-7", placeField("balanced", 5, 1), keeperSpot(true, 1));
		const play = new Play({ rng: new Rng(seed), from: { x: -0.2, y: 0.5, z: 8.7 }, v, fielders });
		const events: PlayEvent[] = [];
		let farthest = 0;
		while (!play.dead) {
			play.update(1 / 60);
			for (const e of play.drain()) {
				events.push(e);
				if (e.type === "lob") expect(ropeRatio(e.fielder), "lets go inside the rope").toBeLessThan(1);
				if (e.type === "catch") expect(ropeRatio(e.fielder), "holds it inside the rope").toBeLessThan(1);
			}
			if (play.lob && play.t < play.lob.at) farthest = Math.max(farthest, ropeRatio(play.lob.fielder));
		}
		if (play.caught) seen.catches++;
		const lob = events.find((e) => e.type === "lob");
		if (!lob) continue;
		seen.lobs++;
		expect(farthest).toBeGreaterThan(1);
		expect(events.filter((e) => e.type === "lob")).toHaveLength(1);
		expect(lob.at - lob.start).toBeGreaterThan(0.8);
		const relay = events.find((e) => e.type === "relay");
		if (relay) {
			seen.relays++;
			expect(relay.from).toBe(lob.fielder);
			expect(play.caught).toBe(relay.fielder);
		}
		// It ends as a catch or as a drop, never both, and never as a six.
		expect(Boolean(play.caught)).toBe(!play.dropped);
		expect(play.boundary).not.toBe(6);
		if (play.dropped) seen.dropped++;
	}
	expect(seen.lobs).toBeGreaterThan(10);
	expect(seen.relays).toBeGreaterThan(0);
	expect(seen.dropped).toBeGreaterThan(0);
	expect(seen.lobs).toBeLessThan(seen.catches / 2);
}, 120_000);

test("a catch on the rope ends the same way however often it is drawn", () => {
	let lobs = 0;
	for (const { v, seed } of toTheRope(500)) {
		if (lobs === 6) break;
		const smooth = playOut(v, seed, 1);
		if (!smooth.play.lob) continue;
		lobs++;
		const jerky = playOut(v, seed, 1, 1 / 30);
		expect(jerky.play.caught?.player.id).toBe(smooth.play.caught?.player.id);
		expect(jerky.play.lob?.to.player.id).toBe(smooth.play.lob.to.player.id);
	}
	expect(lobs).toBe(6);
}, 120_000);
