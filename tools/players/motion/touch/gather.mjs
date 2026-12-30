// What joins a pick-up to the throw that follows it: up out of the stoop, a hop on to the back foot, the front foot
// out towards the target. Each starts as the pick-up itself, from the moment the ball is in the hand, and ends as the
// throw, wound up with both feet down. Drawn facing the target; the game brings the heading round.
import { B, Body, Clip, clamp, ease, lerp, quat, vec, window } from "./body.mjs";
import { ankleOver, BALL, clearTurf, follow, HEEL, look, sole } from "./moves.mjs";
import { untwist } from "./twist.mjs";

const FPS = 60;
/** Frames in which the throwing arm rolls out into an overarm throw. */
const ROLL = 13;

/** The throw each goes into, and how far into it they are wound up. */
const THROWS = {
	over: { clip: "throw_over", into: 0.3 },
	under: { clip: "throw_under", into: 0.3 },
	turn: { clip: "throw_turn", into: 0.15 },
};

/** Seconds, all counted from the ball being in the hand.
 * `to` is when the throw takes over, `body` when the trunk and arms go from one to the other, `brake` when the run is
 * taken off, and `tempo` how fast the pick-up goes on underneath from a given time.
 * `loaded` keeps them from standing up straight on the way: no less of the wind-up than this.
 * `R` and `L` are the steps: off the ground, down again, and how far in front of the hips and to the left of them.
 * The last step of each foot is where the throw wants it. */
const RUN = {
	to: 0.53,
	body: [0.06, 0.5],
	brake: [0.16, 0.6],
	hop: 0.05,
	R: [[0.23, 0.45]],
	L: [[0.16, 0.5]],
};
/** From a stoop or a crouch there is only time to step back into it. */
const STOOPED = {
	to: 0.36,
	body: [0.02, 0.36],
	brake: [0, 0.3],
	hop: 0.02,
	R: [[0.08, 0.27]],
	L: [[0.16, 0.36]],
};
const HIGH = { ...STOOPED, to: 0.38, body: [0.03, 0.38], R: [[0.08, 0.28]], L: [[0.18, 0.38]] };
/** Up off the turf, over a knee, on to the back foot. */
const LAID_OUT = {
	start: 0.75,
	to: 1.2,
	body: [0.75, 1.2],
	brake: [0.75, 1.1],
	tempo: [[0.75, 1.5]],
	R: [[0.84, 1.1]],
	L: [[0.96, 1.2]],
};
/** The slide stands them up over the front foot: then back foot under the hips, front foot out, and hop. */
const SLID = {
	start: 0.2,
	to: 1.2,
	body: [0.55, 1.15],
	brake: [0.55, 1.05],
	hop: 0.04,
	R: [[0.72, 0.98]],
	L: [[0.92, 1.2]],
};
const BOTH = ["over", "under"];
/** A turn takes the time of a longer hop. */
const TURN = { to: 0.56, body: [0.08, 0.52], hop: 0.03, R: [[0.14, 0.36]], L: [[0.24, 0.5]] };
const SOURCES = {
	run: { clip: "pickup_run", ...RUN, throws: [...BOTH, "turn"] },
	catch: { clip: "catch_run", ...RUN, throws: [...BOTH, "turn"] },
	still: { clip: "pickup_still", ...STOOPED, throws: BOTH },
	low: { clip: "catch_low", ...STOOPED, throws: BOTH },
	keep: { clip: "keep_take", ...STOOPED, throws: BOTH },
	high: { clip: "catch_high", ...HIGH, throws: [...BOTH, "turn"], turn: TURN },
	chest: { clip: "catch_chest", ...HIGH, throws: [...BOTH, "turn"], turn: TURN },
	waist: { clip: "catch_waist", ...STOOPED, throws: BOTH },
	slide: { clip: "slide_stop", ...SLID, throws: BOTH },
	dive_L: { clip: "dive_L", ...LAID_OUT, throws: BOTH },
	dive_R: { clip: "dive_R", ...LAID_OUT, throws: BOTH },
	save_L: { clip: "keep_take_L", ...LAID_OUT, throws: BOTH },
	save_R: { clip: "keep_take_R", ...LAID_OUT, throws: BOTH },
};

/** Quintic between two moments. */
const over = (t, [a, b]) => ease((t - a) / (b - a));

function gather(clips, from, how) {
	const { [how]: own, ...shared } = SOURCES[from];
	const { start = 0, body, brake, hop = 0, tempo = [], loaded = 0, ...s } = { ...shared, ...own };
	const [source, target] = [clips.get(s.clip), clips.get(THROWS[how].clip)];
	const { into } = THROWS[how];
	const grab = source.info.events.grab;
	const n = Math.round((s.to - start) * FPS) + 1;
	const end = (n - 1) / FPS;
	const to = start + end;
	// The pick-up may be hurried along, or held back, once the ball is safe.
	const under = [grab + start];
	const rate = (t) => tempo.reduce((r, [at, v, within = 0.2]) => lerp(r, v, ease((t - at) / within)), 1);
	const FINE = 4;
	for (let i = 1; i <= (n - 1) * FINE; i++)
		under.push(under[i - 1] + rate(start + (i - 0.5) / FPS / FINE) / FPS / FINE);
	const src = (t) => source.sample(under[Math.round(clamp(t - start, 0, end) * FPS * FINE)]);
	const dst = (t) => target.sample(Math.max(loaded, into + t - to));

	// The run is taken off smoothly, so the travel comes from the speeds.
	const root = [src(start).root.clone()];
	let [a, x] = [src(start).root, root[0].clone()];
	for (let i = 1; i <= (n - 1) * FINE; i++) {
		const t = start + i / FPS / FINE;
		const b = src(t).root;
		const k = over(t - 0.5 / FPS / FINE, brake);
		x = x.clone().addScaledVector(b.clone().sub(a), 1 - k);
		const [p, q] = [dst(t - 1 / FPS / FINE).root, dst(t).root];
		x.addScaledVector(q.clone().sub(p), k);
		a = b;
		if (i % FINE === 0) root.push(x);
	}
	/** Where the throw's own space sits in this one. */
	const shift = root.at(-1).clone().sub(dst(to).root);

	const frames = [];
	const marks = [];
	for (let i = 0; i < n; i++) {
		const t = start + i / FPS;
		const [p, q] = [src(t), dst(t)];
		const k = over(t, body);
		const b = new Body();
		for (let j = 0; j < b.q.length; j++) {
			b.q[j].slerpQuaternions(p.q[j], q.q[j], k);
			b.o[j].lerpVectors(p.o[j], q.o[j], k);
		}
		b.root.copy(root[i]).setY(0);
		b.solve();
		const mix = lerp(...body, 0.5);
		for (const side of ["L", "R"]) crease(b, side, window(t, start, lerp(start, mix, 0.6), to - 0.06, to));
		look(b, vec(0, -0.12, 1), 0.7 * window(t, body[0], mix, mix, to));
		const wanted = {};
		for (const side of ["R", "L"])
			wanted[side] = foot(side, t, s[side], {
				src,
				p,
				q,
				at: (t) => root[clamp(Math.round((t - start) * FPS), 0, n - 1)],
				shift,
			});
		const mid = (s.R.at(-1)[0] + s.R.at(-1)[1]) / 2;
		b.o[B.hips].y += hop * window(t, s.R.at(-1)[0] - 0.02, mid, mid, to);
		b.solve();
		frames.push(b);
		marks.push(wanted);
	}
	const clip = new Clip(
		`gather_${from}_${how}`,
		{ loop: false, events: { grab: 0 - start }, grabPoint: source.info.grabPoint, into },
		FPS,
		frames,
	);
	follow(
		clip,
		marks.map((m) => ({ R: m.R.to, L: m.L.to })),
	);
	clip.each((b, _, i) => {
		for (const side of ["R", "L"])
			b.reach(`leg_${side}`, marks[i][side].to, { keep: true, rotation: marks[i][side].rotation });
	});
	// The overarm throw is half way through rolling the shoulder out as it takes over.
	if (how !== "under") untwist(clip, "R", n - 1 - ROLL, n - 1);
	return clearTurf(clip);
}

/** Half way between two poses an elbow can fold across its crease. Line it up again. */
function crease(b, side, weight) {
	if (weight <= 0) return;
	const names = ["upperarm", "forearm", "hand"].map((n) => B[`${n}_${side}`]);
	const lined = b.clone().reach(`arm_${side}`, b.at(`hand_${side}`));
	for (const n of names) b.q[n].slerp(lined.q[n], weight);
	b.solve();
}

/** Ankle and boot of one foot: as the pick-up has it, then through its steps, then as the throw has it. */
function foot(side, t, steps, { src, p, q, at: root, shift }) {
	const name = `foot_${side}`;
	// A foot that pushes off leaves from where it stood, whatever the pick-up does with it next.
	const [[off]] = steps;
	const stood = sole(src(off), side)[BALL].y < 0.05 && t > off ? src(off) : p;
	let ball = sole(stood, side)[BALL];
	let turn = stood.R[B[name]].clone();
	for (const [off, down, at] of steps) {
		const k = over(t, [off, down]);
		if (k <= 0) break;
		let mark;
		let rotation;
		if (at) {
			mark = root(down)
				.clone()
				.setY(0)
				.add(vec(at[1], 0, at[0]));
			rotation = quat();
		} else {
			mark = sole(q, side)[BALL].add(shift);
			rotation = q.R[B[name]];
		}
		const high = ball.y;
		ball = ball.clone().lerp(mark, k);
		ball.y = lerp(high, mark.y, k) + 0.1 * Math.sin(Math.PI * clamp((t - off) / (down - off), 0, 1)) ** 1.2;
		turn = quat().slerpQuaternions(turn, rotation, k);
	}
	const to = ankleOver(side, BALL, ball, turn);
	to.y = Math.max(to.y, ankleOver(side, HEEL, vec(ball.x, 0, ball.z), turn).y);
	return { to, rotation: turn };
}

export const gathers = (clips) =>
	Object.entries(SOURCES).flatMap(([from, { throws }]) => throws.map((how) => gather(clips, from, how)));
