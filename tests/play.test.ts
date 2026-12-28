import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { TEAMS } from "../src/data/teams.ts";
import { DIFFICULTY } from "../src/sim/ai.ts";
import { ropeGap, ropeRatio, STUMPS_Z } from "../src/sim/ballistics.ts";
import { keeperSpot, placeField } from "../src/sim/field.ts";
import { dropChance, FEET, fumbleChance, makeFielders, Play, type PlayEvent } from "../src/sim/play.ts";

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
	expect(dropChance(80, { dive: false, t: 2, speed: 18 }, easy.slips.theirs)).toBeGreaterThan(0.3);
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

const BALLS = 2400;
const played: { play: Play; events: PlayEvent[] }[] = [];
/** Lofted to the rope, hit hard along the ground, and pushed into the ring for a risky run, in turn. */
function manyBalls(watch: (play: Play, events: PlayEvent[], k: number) => void) {
	const players = TEAMS.ind.players;
	const bowler = players.find((p) => p.bowl?.style === "legspin")?.id as string;
	const rng = new Rng(5);
	for (let k = played.length; k < BALLS; k++) {
		const kind = k % 3;
		const [angle, up] = [rng.range(-1.9, 1.9), kind === 0 ? rng.range(0.4, 0.85) : rng.range(-0.08, 0.14)];
		const pace = kind === 2 ? rng.range(8, 22) : rng.range(29, 36);
		const flat = Math.cos(up) * pace;
		const play = new Play({
			rng: new Rng(k),
			from: { x: 0, y: 0.6, z: 8.5 },
			v: { x: Math.sin(angle) * flat, y: Math.sin(up) * pace, z: -Math.cos(angle) * flat },
			fielders: makeFielders(players, bowler, placeField("balanced", 5, 1), keeperSpot(true, 1)),
			autoRun: kind === 2 ? -0.35 : 0.2,
		});
		const events: PlayEvent[] = [];
		while (!play.dead) {
			play.update(1 / 60);
			events.push(...play.drain());
			const f = play.holder;
			if (f && !play.boundary && !play.runout && ropeGap(f) < FEET)
				expect.fail(`ball ${k}: over the rope with the ball in hand, and no boundary`);
		}
		played.push({ play, events });
	}
	for (const [k, { play, events }] of played.entries()) watch(play, events, k);
}

test("at the rope a fielder leaps, parries, relays or is beaten, and the boundary is given honestly", () => {
	const seen: Record<string, number> = {};
	let carried = 0;
	manyBalls((play, events, k) => {
		for (const e of events) seen[e.type] = (seen[e.type] ?? 0) + 1;
		const say = `ball ${k}: ${events.map((e) => e.type).join(" ")}`;
		const four = events.find((e) => e.type === "boundary");
		if (four?.by) carried++;
		if (events.some((e) => e.type === "ropeMiss")) {
			const miss = events.findIndex((e) => e.type === "ropeMiss");
			expect(
				events.slice(miss + 1).some((e) => e.type === "boundary"),
				say,
			).toBe(true);
		}
		if (four && !four.overthrow) {
			// Never six once it has touched the grass.
			const bounced = events.slice(0, events.indexOf(four)).some((e) => e.type === "bounce");
			if (bounced) expect(four.runs, say).toBe(4);
			expect(play.caught, say).toBeUndefined();
		}
		const relay = events.findIndex((e) => e.type === "relay");
		if (relay >= 0) {
			const e = events[relay] as PlayEvent & { type: "relay" };
			expect(e.from, say).not.toBe(e.fielder);
			expect(events[relay + 1]?.type, say).toMatch(/catch|grab/);
			expect(
				events.slice(0, relay).some((x) => (x.type === "parry" || x.type === "lob") && x.fielder === e.from),
				say,
			).toBe(true);
		}
		const leap = events.findIndex((e) => e.type === "leap");
		if (leap >= 0) expect(events[leap + 1]?.type, say).toMatch(/catch|grab|parry|lob|drop|fumble|relay/);
	});
	for (const e of ["leap", "parry", "lob", "relay", "ropeMiss", "catch", "grab"])
		expect(seen[e] ?? 0, e).toBeGreaterThan(0);
	// They know where the rope is, so treading on it with the ball is a rarity.
	expect(carried).toBeLessThan(BALLS * 0.01);
}, 60_000);

test("a run out says who was short, at which end and by how long", () => {
	let outs = 0;
	const seen = { direct: 0, crossed: 0, overthrow: 0 };
	manyBalls((play, events, k) => {
		const throwAstray = events.find((e) => e.type === "overthrow");
		if (throwAstray) {
			seen.overthrow++;
			const at = events.indexOf(throwAstray);
			expect(events.slice(0, at).some((e) => e.type === "throw" && e.fielder === throwAstray.fielder)).toBe(true);
			// Whoever goes after it, the runs already made still count.
			expect(play.runs, `ball ${k}`).toBeGreaterThanOrEqual(play.overthrown?.runs ?? 99);
		}
		const e = events.find((x) => x.type === "runout");
		if (!e) return;
		outs++;
		if (e.direct) seen.direct++;
		if (e.crossed) seen.crossed++;
		expect(e.margin).toBeGreaterThan(0);
		expect(e.margin).toBeLessThan(1.6);
		// A direct hit runs on past them. Otherwise somebody is at the stumps with it.
		if (!e.direct) expect(Math.abs(play.ball.p.z - e.end * STUMPS_Z), `ball ${k}`).toBeLessThan(1.5);
		// On an odd run the striker is on the way back.
		const toEnd = play.runs % 2 === 0 ? -1 : 1;
		expect(e.who === "striker" ? toEnd : -toEnd, `ball ${k}`).toBe(e.crossed ? e.end : -e.end);
	});
	expect(outs).toBeGreaterThan(5);
	for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(0);
}, 60_000);

test("a run called when the player is told it is safe is made, and a risky one sometimes is not", () => {
	const [ours, rng] = [TEAMS.ind.players, new Rng(5)];
	const bowler = ours.find((p) => p.bowl)?.id as string;
	const tally = { safe: { calls: 0, out: 0 }, risky: { calls: 0, out: 0 } };
	for (let seed = 0; seed < 1500; seed++) {
		const [a, v] = [rng.range(0, Math.PI * 2), rng.range(6, 27)];
		const play = new Play({
			rng: new Rng(seed),
			from: { x: 0, y: 0.5, z: 8.7 },
			v: { x: Math.sin(a) * v, y: rng.range(-2, 3), z: Math.cos(a) * v },
			fielders: makeFielders(ours, bowler, placeField("balanced", 5, 1), keeperSpot(false, 1)),
		});
		const want = seed % 2 ? "safe" : "risky";
		/** Seconds the player takes to see it. */
		let react = 0.25;
		let called = 0;
		while (!play.dead) {
			play.update(1 / 60);
			if (play.caught || play.boundary || play.runout) expect(play.opening).toBeUndefined();
			if (called || (play.opening !== want && react === 0.25)) continue;
			react -= 1 / 60;
			if (react > 0 && want === "safe") continue;
			// Too late if the ball went dead in the meantime.
			if (!play.opening) break;
			called = play.runs + (play.running ? 2 : 1);
			play.call();
			expect(play.opening).toBeUndefined();
		}
		if (!called || play.boundary || play.overthrown) continue;
		tally[want].calls++;
		if (play.runout) tally[want].out++;
		else expect(play.runs, `seed ${seed}`).toBe(called);
	}
	expect(tally.safe.calls).toBeGreaterThan(100);
	expect(tally.safe.out / tally.safe.calls).toBeLessThan(0.02);
	expect(tally.risky.calls).toBeGreaterThan(100);
	expect(tally.risky.out / tally.risky.calls).toBeGreaterThan(0.02);
	expect(tally.risky.out / tally.risky.calls).toBeLessThan(0.5);
}, 60_000);
