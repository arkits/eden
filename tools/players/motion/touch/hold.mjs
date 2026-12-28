// How a batter holds the bat when nobody is bowling: the back of the blade to whoever stands in front, the face to the
// batter's own legs. That is what the grip of every stroke gives once the hands hang. The bake turned the bat half round
// inside the gloves on the way into the idle, so everything that ended there showed its face.
import { about, B, clamp, ease, fingersOf, quat, vec, window } from "./body.mjs";
import { glancing, gloves, grips, helmet } from "./life.mjs";
import { TRUNK } from "./moves.mjs";

const Y = vec(0, 1, 0);
const TURN = 2 * Math.PI;

/** Which way out of the palm of the top hand the face of the bat points, round the handle. */
export function rolled(b) {
	const fingers = b.at("middle_01_L").sub(b.at("hand_L"));
	const palm = b.at("pinky_01_L").sub(b.at("index_01_L")).cross(fingers);
	palm.applyQuaternion(b.R[B.socket_bat].clone().invert());
	return Math.atan2(palm.x, palm.z);
}

/** Turn the bat round its own handle, and leave the hands where they are. */
export function spin(b, angle) {
	b.q[B.socket_bat].multiply(about(Y, angle));
	return b.solve();
}

/** The roll of the bat through a clip, without jumps of a full turn. */
function unwrapped(clip) {
	const out = [];
	for (const b of clip.frames) {
		const a = rolled(b);
		const last = out.at(-1) ?? a;
		out.push(a + TURN * Math.round((last - a) / TURN));
	}
	return out;
}

/** The grip of the follow-through lasts until the bat hangs again. */
export function keepGrip(clip, idle, from) {
	const rolls = unwrapped(clip);
	const start = Math.round(from * clip.fps);
	const last = clip.frames.length - 1;
	const end = rolled(idle.frames[0]);
	const goal = end + TURN * Math.round((rolls[start] - end) / TURN);
	return clip.each((b, _, i) => {
		if (i <= start) return;
		const k = (i - start) / (last - start);
		const want = rolls[start] + (goal - rolls[start]) * ease(k);
		// The bake is already turning it by now, so take over from it within a tenth of a second.
		const own = clamp((i - start) / (0.1 * clip.fps), 0, 1);
		spin(b, (rolls[i] - want) * own);
	});
}

const TOE = vec(0, 0.86, 0);
const SIDES = ["L", "R"];
const UPPER = [...TRUNK, "neck", "head", "clavicle_L", "clavicle_R"];
/** Waiting between balls, as in the film: the weight on the back leg, the shoulders dropped and a little forward, and the
 * gloves low enough for the toe of the bat to hang by the laces. */
const WAIT = {
	hips: vec(-0.022, -0.016, -0.02),
	lean: 0.13,
	chest: 0.05,
	grip: vec(-0.065, 0.962, 0.195),
	toe: vec(-0.23, 0.11, 0.325),
};

/** Ease a pose that ends in the idle of the bake into the one above. The boots stay where they are. */
function settler(idle) {
	const was = idle.frames[0];
	const line = (a, b) => b.clone().sub(a).normalize();
	const turn = quat().setFromUnitVectors(
		line(was.at("socket_bat"), was.at("socket_bat", TOE)),
		line(WAIT.grip, WAIT.toe),
	);
	const move = WAIT.grip.clone().sub(was.at("socket_bat"));
	return (b, w) => {
		if (w <= 0) return b;
		const feet = SIDES.map((s) => [b.at(`foot_${s}`), b.R[B[`foot_${s}`]].clone()]);
		const grip = b.at("socket_bat");
		const by = quat().slerp(turn, w);
		const hands = SIDES.map((s) => [
			b.at(`hand_${s}`).sub(grip).applyQuaternion(by).add(grip).addScaledVector(move, w),
			by.clone().multiply(b.R[B[`hand_${s}`]]),
		]);
		const eyes = b.R[B.head].clone();
		b.o[B.hips].addScaledVector(WAIT.hips, w);
		b.solve();
		const across = vec(1, 0, 0).applyQuaternion(b.R[B.hips]);
		b.turn(TRUNK, about(across, WAIT.lean * w).multiply(about(Y, WAIT.chest * w)));
		b.set("head", b.R[B.head].clone().slerp(eyes, 0.8));
		for (const [k, s] of SIDES.entries()) {
			b.reach(`leg_${s}`, feet[k][0], { rotation: feet[k][1], keep: true });
			b.reach(`arm_${s}`, hands[k][0], { rotation: hands[k][1], keep: true });
		}
		return b;
	};
}

/** One hand on the bat, as in the run: the face lies along the palm, so the toe slides over the crease on its edge. */
const oneHanded = (clip) => clip.each((b) => spin(b, rolled(b)));

/** Which way the face of a hanging bat points, round from straight ahead of the hips to the batter's left. */
export function faces(b) {
	const [face, ahead] = ["socket_bat", "hips"].map((n) => vec(0, 0, 1).applyQuaternion(b.R[B[n]]));
	const a = Math.atan2(face.x, face.z) - Math.atan2(ahead.x, ahead.z);
	return a - TURN * Math.floor(a / TURN);
}
/** How far down the bat points, from -1 to 1. */
export const hangs = (b) => -vec(0, 1, 0).applyQuaternion(b.R[B.socket_bat]).y;

/** Even out a run of numbers over about `seconds` on each side. */
function blur(values, seconds, fps) {
	const wide = seconds * fps;
	const far = Math.ceil(3 * wide);
	return values.map((_, i) => {
		let [sum, total] = [0, 0];
		for (let k = -far; k <= far; k++) {
			const w = Math.exp(-0.5 * (k / wide) ** 2);
			sum += w * values[clamp(i + k, 0, values.length - 1)];
			total += w;
		}
		return sum / total;
	});
}

/** Both gloves are on the handle. */
function gripped(b) {
	const hand = b.at("hand_R").sub(b.at("socket_bat")).applyQuaternion(b.R[B.socket_bat].clone().invert());
	return Math.hypot(hand.x, hand.z) < 0.13 && Math.abs(hand.y - 0.1) < 0.15;
}

/** How much of a turn of the bat the bottom hand follows, through a clip: it lets go and takes hold gradually. */
const following = (clip) =>
	blur(
		clip.frames.map((b) => (gripped(b) ? 1 : 0)),
		0.07,
		clip.fps,
	);

/** Turn the bat about the top of its handle, with the gloves that are on it. */
function tilt(b, axis, angle, follows, keep = true) {
	const grip = b.at("socket_bat");
	for (const [s, share] of [
		["L", 1],
		["R", follows],
	]) {
		if (share < 1e-3) continue;
		const by = about(axis, angle * share);
		b.reach(`arm_${s}`, b.at(`hand_${s}`).sub(grip).applyQuaternion(by).add(grip), {
			rotation: by.multiply(b.R[B[`hand_${s}`]]),
			keep,
		});
	}
	return b;
}

/** Roll the forearm out of its twist while the bat hangs, so that the face turns away from whoever is in front. The bat
 * stays on its line: the hands go round the handle with it. `side` is 1 to turn the face past the batter's left hip and
 * -1 past the right one. */
const AWAY = 2.3;
function away(clip, side = 1, from = -1) {
	const turns = clip.frames.map((b, i) => {
		const a = faces(b);
		const left = (side > 0 ? a : TURN - a) % TURN;
		// A little beyond straight ahead counts as the front as well.
		const short = AWAY - (left > 1.75 * Math.PI ? left - TURN : left);
		return short > 0 ? side * short * ease(hangs(b) / 0.35) * ease((i / clip.fps - from) / 0.3) : 0;
	});
	return rollHands(clip, turns);
}
/** The same for a bat that hangs all through a clip, and swings behind the batter on the way: it stays turned away, and
 * goes from one side to the other past the batter's back and never past the front. */
function awayAllThrough(clip) {
	let last = 0;
	const turns = clip.frames.map((b) => {
		const a = faces(b);
		last = a + TURN * Math.round((last - a) / TURN);
		return clamp(a > 1.75 * Math.PI ? 0 : a, AWAY, TURN - AWAY) - last;
	});
	return rollHands(clip, turns);
}
function rollHands(clip, turns) {
	const smooth = blur(turns, 0.12, clip.fps);
	const follows = following(clip);
	return clip.each((b, _, i) => {
		// The bat hangs, so a turn to the left is a turn against its own axis.
		const axis = vec(0, -1, 0).applyQuaternion(b.R[B.socket_bat]);
		if (Math.abs(smooth[i]) > 1e-3) tilt(b, axis, smooth[i], follows[i], false);
	});
}

/** The turns from one run of rotations to another, each the same way round as the one before it. Two hands half a turn
 * apart would otherwise swap directions from frame to frame. `first` is the frame to take the short way at. */
function turns(from, to, first) {
	const out = from.map((q, i) => to[i].clone().multiply(q.clone().invert()));
	const flip = (q) => q.set(-q.x, -q.y, -q.z, -q.w);
	if (out[first].w < 0) flip(out[first]);
	for (let i = first + 1; i < out.length; i++) if (out[i].dot(out[i - 1]) < 0) flip(out[i]);
	for (let i = first - 1; i >= 0; i--) if (out[i].dot(out[i + 1]) < 0) flip(out[i]);
	return out;
}
/** Part of a turn, which may be more than half way round. */
function part(q, w) {
	const angle = 2 * Math.acos(clamp(q.w, -1, 1));
	const axis = vec(q.x, q.y, q.z);
	return axis.lengthSq() < 1e-12 ? quat() : about(axis.normalize(), angle * w);
}

/** Bring the arms, the gloves and the bat to where another pose has them, as seen from the chest. `weight` is by time and
 * `first` a time when it is 1. */
function armsOf(clip, rest, weight, first) {
	const back = rest.R[B.chest].clone().invert();
	const seen = (b, n) => b.R[B.chest].clone().multiply(back).multiply(rest.R[B[n]]);
	const way = Object.fromEntries(
		SIDES.map((s) => {
			const hand = `hand_${s}`;
			const own = clip.frames.map((b) => b.R[B[hand]].clone());
			return [
				s,
				turns(
					own,
					clip.frames.map((b) => seen(b, hand)),
					Math.round(first * clip.fps),
				),
			];
		}),
	);
	return clip.each((b, t, i) => {
		const w = weight(t);
		if (w < 1e-4) return;
		const chest = b.R[B.chest].clone();
		for (const s of SIDES) {
			const [upper, lower, hand] = ["upperarm", "forearm", "hand"].map((n) => `${n}_${s}`);
			const carry = (n) =>
				rest.at(n).sub(rest.at("chest")).applyQuaternion(back).applyQuaternion(chest).add(b.at("chest"));
			const elbow = (at) => at(lower).sub(at(upper)).normalize();
			const to = b.at(hand).lerp(carry(hand), w);
			const pole = elbow((n) => b.at(n)).lerp(elbow(carry), w);
			b.reach(`arm_${s}`, to, { rotation: part(way[s][i], w).multiply(b.R[B[hand]]), pole });
			for (const f of fingersOf(s)) b.q[f].slerp(rest.q[f], w);
		}
		b.q[B.socket_bat].slerp(rest.q[B.socket_bat], w);
		b.o[B.socket_bat].lerp(rest.o[B.socket_bat], w);
	});
}

/** Start and finish with the trunk, the gloves and the bat as in the idle, and leave it between the first two times and
 * come back to it between the last two. */
function between(clip, idle, [from, out, back, to]) {
	const rest = idle.frames[0];
	const middle = (out + back) / 2;
	const half = (keep) => (t) => (keep(t) ? 1 - window(t, from, out, back, to) : 0);
	clip.each((b, t) => {
		for (const n of UPPER) b.q[B[n]].slerp(rest.q[B[n]], half(() => true)(t));
	});
	armsOf(
		clip,
		rest,
		half((t) => t < middle),
		0,
	);
	return armsOf(
		clip,
		rest,
		half((t) => t >= middle),
		(clip.frames.length - 1) / clip.fps,
	);
}

/** Bowled: the bat stays low once it has missed, where the bake hauled both gloves up to the chin. */
function beaten(clip) {
	away(clip, 1, 0.5);
	const low = clip.sample(0.82);
	return keepOut(
		armsOf(clip, low, (t) => ease((t - 0.8) / 0.45), 0.82),
		0.6,
	);
}
/** The bake snapped the wrist round in one frame as the bat came off the turf after a turn. */
function unsnapped(clip) {
	const [a, z] = [19, clip.frames.length - 1];
	const wrist = (b) => b.R[B.chest].clone().invert().multiply(b.R[B.hand_L]);
	const [from, to] = [a, z].map((i) => wrist(clip.frames[i]));
	return clip.each((b, _, i) => {
		if (i > a) b.set("hand_L", b.R[B.chest].clone().multiply(from.clone().slerp(to, ease((i - a) / (z - a)))));
	});
}

const RUNNING = ["bat_run_in", "bat_turn", "bat_backup"];
/** When each celebration leaves the idle hold and is back in it, in seconds. */
const JOY = {
	bat_fifty: [0, 0.45, 2.75, 3.3],
	bat_leap: [0, 0.5, 2.5, 3.05],
	bat_pump: [0, 0.4, 2, 2.5],
	bat_roar: [0.17, 0.5, 2.2, 2.6],
};

// The blade from the shoulder to the toe, and the pads as thick lines from joint to joint.
const BLADE = [0.05, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.86].flatMap((y) =>
	(y < 0.3 ? [0] : [-0.05, 0, 0.05]).flatMap((x) => [-0.03, 0.018].map((z) => vec(x, y, z))),
);
const PAD = 0.085;
const LEGS = SIDES.flatMap((s) => [
	[`thigh_${s}`, `shin_${s}`],
	[`shin_${s}`, `foot_${s}`],
]);
/** Air between the blade and the nearest pad. */
export function clearance(b) {
	let least = 1;
	const lines = LEGS.map(([a, c]) => [b.at(a), b.at(c).sub(b.at(a))]);
	for (const point of BLADE) {
		const p = b.at("socket_bat", point);
		for (const [a, along] of lines) {
			const k = clamp(p.clone().sub(a).dot(along) / along.lengthSq(), 0, 1);
			least = Math.min(least, p.distanceTo(a.clone().addScaledVector(along, k)) - PAD);
		}
	}
	return least;
}
/** The lowest corner of the blade. */
export const lowest = (b) => Math.min(...BLADE.map((p) => b.at("socket_bat", p).y));

/** Swing the toe out from where it would go through the turf or a pad. A pad is passed in front, or on the
 * outside with the bat carried at the left. */
function keepOut(clip, from = 0, aside = false) {
	const turf = (b) => vec(0, 1, 0).applyQuaternion(b.R[B.socket_bat]).cross(Y).normalize();
	const pads = (b) => (aside ? vec(0, 0, 1) : vec(-1, 0, 0)).applyQuaternion(b.R[B.hips]);
	const air = 0.015;
	const follows = following(clip);
	for (const [axis, clear] of [
		[turf, (b) => lowest(b) > 0.012],
		[pads, (b) => clearance(b) > air],
		[turf, (b) => lowest(b) > 0.012],
	]) {
		const need = clip.frames.map((b, i) => {
			if (i / clip.fps < from) return 0;
			let a = 0;
			while (a < 1.2 && !clear(tilt(b.clone(), axis(b), a, follows[i]))) a += 0.02;
			return a;
		});
		if (!need.some(Boolean)) continue;
		const wide = 0.1 * clip.fps;
		clip.each((b, t, i) => {
			const a = Math.max(...need.map((n, k) => n * Math.exp(-0.5 * ((k - i) / wide) ** 2)));
			if (a > 1e-3) tilt(b, axis(b), a * ease((t - from) / 0.1 + (from ? 0 : 1)), follows[i]);
		});
	}
	return clip;
}

/** When the follow-through of each stroke ends and the bat starts to come down, in frames at 30 a second (HOLD in
 * recovery.py). */
const DOWN = {
	drive_on: 28,
	drive_cover: 20,
	drive_straight: 20,
	loft_straight: 31,
	loft_cover: 18,
	defend_back: 37,
	defend_front: 43,
	late_cut: 31,
	leave: 32,
	cut: 22,
	ramp: 24,
	reverse_sweep: 27,
};

export function hold(clips) {
	const loose = grips(clips.get("idle"));
	const idle = clips.get("bat_idle").clone();
	const turn = rolled(idle.frames[0]) + Math.PI / 2;
	const settle = settler(idle);
	idle.each((b) => settle(spin(b, turn), 1));
	const lower = (clip, from) => {
		const end = (clip.frames.length - 1) / clip.fps;
		return keepOut(
			keepGrip(clip, idle, from).each((b, t) => settle(b, ease((t - from) / (end - from)))),
			from,
		);
	};
	const change = (clip) => {
		const stroke = clip.info.stroke ?? clip.name;
		if (clips.get(stroke).info.events.contact) return lower(clip, (DOWN[stroke] ?? 33) / 30);
		if (JOY[clip.name]) {
			const turned = clip.name === "bat_pump" ? awayAllThrough(clip) : away(clip);
			return keepOut(between(turned, idle, JOY[clip.name]));
		}
		if (RUNNING.includes(clip.name)) {
			if (clip.name === "bat_turn") unsnapped(clip);
			return keepOut(oneHanded(clip), 0, true);
		}
		if (clip.name === "bat_bowled") return beaten(clip);
		if (clip.name === "bat_spread") return away(clip);
		if (clip.name === "bat_sword") return away(clip, -1);
		// The same drive at half speed.
		if (clip.name === "bat_rehearse") return lower(clip, 1.7);
	};
	const changed = [...clips.values()].map((clip) => change(clip.clone())).filter(Boolean);
	return [idle, gloves(idle, loose), helmet(idle, loose), glancing(idle), ...changed];
}
