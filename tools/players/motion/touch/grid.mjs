// The eight variants round a stroke: the same swing on the same clock, taken to another line and height.
import { about, B, Clip, clamp, ease, quat, vec, window } from "./body.mjs";
import { clearTurf, follow, leaning, TRUNK } from "./moves.mjs";

const SWEET = vec(0, 0.69, 0.018);
const TOE = vec(0, 0.86, 0);
const FPS = 30;
const sides = ["L", "R"];

/** How each stroke reaches. `foot` strides to the ball between `go` and comes home between `home`; the other one follows
 * a little. `body` is the share of the line the hips cover, and `sink` how far they may drop or rise for the height.
 * `tilt` is the share of the rest of the height that comes from the angle of the bat, and `ahead` how many
 * metres further forward the bat meets the ball for each metre of height. Such a bat only lifts its toe: it does not
 * lean over with the trunk. */
const FRONT = { foot: "L", other: 0, body: 0.56, sink: [-0.13, 0.07], tilt: 0 };
const BACK = { foot: "R", other: 0.15, body: 0.4, sink: [-0.11, 0.05], tilt: 0.45 };
const REACH = {
	drive_straight: { ...FRONT, go: [0.05, 0.28], home: [1.5, 1.8] },
	drive_cover: { ...FRONT, go: [0.05, 0.28], home: [1.5, 1.8] },
	drive_on: { ...FRONT, go: [0.05, 0.28], home: [1.5, 1.8] },
	loft_straight: { ...FRONT, go: [0.04, 0.27], home: [1.5, 1.8] },
	loft_cover: { ...FRONT, go: [0.04, 0.27], home: [1.5, 1.8] },
	defend_front: { ...FRONT, body: 0.72, go: [0.06, 0.27], home: [1.66, 1.9] },
	flick: { ...FRONT, go: [0.1, 0.31], home: [1.54, 1.84], tilt: 0.55, ahead: 0.7, sink: [-0.13, 0.12] },
	sweep: { ...FRONT, go: [0.03, 0.22], home: [1.4, 1.75], sink: [0, 0] },
	slog_sweep: { ...FRONT, go: [0.02, 0.2], home: [1.28, 1.52], sink: [0, 0] },
	slog_mid: { ...FRONT, go: [0.18, 0.36], home: [1.4, 1.64], tilt: 0.3 },
	pull: { ...BACK, go: [0.03, 0.18], home: [1.5, 1.74], trail: [0.14, 0.31], back: [1.24, 1.5] },
	hook: { ...BACK, go: [0.03, 0.18], home: [1.06, 1.32], trail: [0.14, 0.31], back: [1.32, 1.56] },
	cut: { ...BACK, go: [0.03, 0.19], home: [1.46, 1.7], trail: [0.15, 0.32], back: [1.2, 1.46] },
};
const away = (t, go, home) => ease((t - go[0]) / (go[1] - go[0])) * (1 - ease((t - home[0]) / (home[1] - home[0])));

/** Meet the ball `by` further along each axis than the stroke does. */
function reach(clip, name, by, plan) {
	const { foot, other, body, sink, tilt, ahead = 0, go, home, trail = go, back = home } = plan;
	const hit = clip.info.events.contact;
	const frames = Array.from({ length: Math.round(((clip.frames.length - 1) / clip.fps) * FPS) + 1 }, (_, i) =>
		clip.sample(i / FPS),
	);
	const out = new Clip(name, { loop: false, events: clip.info.events, stroke: clip.name }, FPS, frames);
	const aim = clip
		.event("contact")
		.at("socket_bat", SWEET)
		.add(by)
		.add(vec(0, 0, ahead * by.y));
	const hips = vec(by.x * body, clamp(by.y * 0.5, ...sink), by.z);
	const low = clamp(-by.y, -0.3, 0.3);
	const feet = [];
	out.each((b, t) => {
		const marks = sides.map((s) => {
			const k = s === foot ? 0.9 * away(t, go, home) : other * away(t, trail, back);
			return {
				to: b.at(`foot_${s}`).add(vec(by.x * k, 0, s === foot ? by.z * k : 0)),
				rotation: b.R[B[`foot_${s}`]].clone(),
			};
		});
		feet.push(marks);
		const up = window(t, 0.02, 0.36, 0.5, 1.1);
		const eyes = b.R[B.head].clone();
		b.root.addScaledVector(hips.clone().setY(0), away(t, [0, 0.36], home));
		b.o[B.hips].y += hips.y * up;
		b.solve();
		// Bend to a low ball and stand up to a high one.
		b.turn(TRUNK, about(leaning(b).axis, -(low > 0 ? 0.6 : 1.3) * low * up));
		b.set("head", b.R[B.head].clone().slerp(eyes, 0.8));
	});
	follow(
		out,
		feet.map(([L, R]) => ({ L: L.to, R: R.to })),
	);
	out.each((b, _, i) => {
		for (const [k, s] of sides.entries())
			b.reach(`leg_${s}`, feet[i][k].to, { keep: true, rotation: feet[i][k].rotation });
	});
	// The hands and the bat move as one, so the grip stays as it was.
	const swing = (b, on, angle, move) => {
		if (on <= 0) return b;
		const grip = b.at("socket_bat");
		const upright = quat().slerp(lean, on);
		const blade = b.at("socket_bat", SWEET).sub(grip).applyQuaternion(upright);
		const turn = about(vec(-blade.z, 0, blade.x).normalize(), angle * on).multiply(upright);
		const hands = sides.map((s) => [
			b.at(`hand_${s}`).sub(grip).applyQuaternion(turn).add(grip).addScaledVector(move, on),
			turn.clone().multiply(b.R[B[`hand_${s}`]]),
		]);
		for (const [k, s] of sides.entries()) {
			const [to, rotation] = hands[k];
			b.reach(`arm_${s}`, to, { keep: true, rotation });
			// Bring the elbow back to its crease as well, without moving it.
			const bones = [`upperarm_${s}`, `forearm_${s}`];
			const kept = bones.map((n) => b.R[B[n]].clone());
			b.reach(`arm_${s}`, to, { rotation });
			const own = bones.map((n) => b.R[B[n]].clone());
			for (const [i, n] of bones.entries()) b.set(n, kept[i].slerp(own[i], on));
			b.set(`hand_${s}`, rotation);
		}
		return b;
	};
	const met = out.event("contact").clone();
	const short = aim.clone().sub(met.at("socket_bat", SWEET));
	const lean = quat();
	if (ahead) lean.copy(clip.event("contact").R[B.socket_bat]).multiply(met.R[B.socket_bat].clone().invert());
	const blade = met.at("socket_bat", SWEET).sub(met.at("socket_bat")).applyQuaternion(lean);
	const angle = clamp((short.y * tilt) / Math.hypot(blade.x, blade.z), -0.45, 0.45);
	const move = short.clone();
	for (let k = 0; k < 8; k++) move.add(aim.clone().sub(swing(met.clone(), 1, angle, move).at("socket_bat", SWEET)));
	out.each((b, t) => swing(b, window(t, 0.06, hit, hit, 1), angle, move));
	return clearTurf(out);
}

/** A blend-space for a stroke that the bake has none for. */
export const blank = (name, lines, heights) => ({
	lines,
	heights,
	step: 0.1,
	grid: ["l", "c", "r"].map((i) =>
		["d", "m", "u"].map((j) => ({ clip: i + j === "cm" ? name : `${name}__${i}_${j}` })),
	),
});

/** Every variant of a finished stroke, on the lines and heights of the blend-space it had. */
export function variants(clip, space = clip.info.blendSpace) {
	const plan = REACH[clip.name];
	const met = clip.event("contact");
	const hit = met.at("socket_bat", SWEET);
	const { lines, heights, grid } = space;
	lines[1] = hit.x;
	heights[1] = hit.y;
	// The toe of the bat stays out of the turf.
	heights[0] = Math.max(heights[0], hit.y - Math.max(0.015, met.at("socket_bat", TOE).y - 0.005));
	return grid.flatMap((column, i) =>
		column.flatMap((node, j) => {
			if (node.clip === clip.name) return [];
			const by = vec(lines[i] - hit.x, heights[j] - hit.y, -0.045 * (j - 1));
			return [reach(clip, node.clip, by, plan)];
		}),
	);
}
