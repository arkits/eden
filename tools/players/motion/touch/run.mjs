// Running between the wickets: the bat goes down on the turf before the batter is home.
import { about, B, ease, lerp, NAMES, quat, vec, window } from "./body.mjs";
import { look, TRUNK } from "./moves.mjs";

const X = vec(1, 0, 0);
const TOE = vec(0, 0.86, 0);

/** Turn the wrist until the toe of the bat is on the turf, by `weight`. */
function ground(b, weight) {
	if (weight <= 0) return;
	const was = b.R[B.hand_L].clone();
	for (let k = 0; k < 6; k++) {
		const grip = b.at("socket_bat");
		const blade = b.at("socket_bat", TOE).sub(grip);
		const down = vec(blade.x, 0, blade.z).normalize();
		const drop = Math.max(-0.9, (0.035 - grip.y) / blade.length());
		down.multiplyScalar(Math.sqrt(1 - drop * drop)).setY(drop);
		b.set("hand_L", quat().setFromUnitVectors(blade.normalize(), down).multiply(b.R[B.hand_L]));
	}
	b.set("hand_L", was.slerp(b.R[B.hand_L], weight));
}

/** The lunge held the bat a foot off the turf. */
export function slide(clip) {
	return clip.each((b, t) => ground(b, window(t, 0.25, 0.45, 1.05, 1.35)));
}

/** Run the bat in: lean forward, slide the toe along the turf over the crease, stand up and pull up in a few steps. */
export function runIn(clips) {
	const clip = clips.get("run_stop").clone("bat_ground");
	const run = clips.get("bat_run");
	const end = clips.get("bat_slide").frames.at(-1);
	const reach = clips.get("bat_slide").sample(1.1);
	const UP = NAMES.slice(B.spine).filter((n) => !/^(thigh|shin|foot|toe)/.test(n));
	return clip.each((b, t) => {
		const feet = ["L", "R"].map((s) => [b.at(`foot_${s}`), b.R[B[`foot_${s}`]].clone()]);
		const start = run.sample(t);
		const home = ease((t - 0.4) / 0.5);
		for (const n of UP) {
			b.q[B[n]].slerpQuaternions(start.q[B[n]], end.q[B[n]], home);
			b.o[B[n]].lerpVectors(start.o[B[n]], end.o[B[n]], home);
		}
		const down = window(t, 0, 0.36, 0.55, 1.1);
		b.o[B.hips].y -= 0.1 * down;
		b.solve();
		b.set("hips", b.R[B.hips].clone().slerp(about(X, 0.45), down));
		// The left shoulder leads.
		const lean = about(X, 1.05).multiply(about(vec(0, 1, 0), -0.55));
		for (const [k, n] of TRUNK.entries())
			b.set(n, b.R[B[n]].clone().slerp(about(X, 0.45).slerp(lean, (k + 1) / 3), down));
		for (const [k, s] of ["L", "R"].entries()) b.reach(`leg_${s}`, feet[k][0], { rotation: feet[k][1], keep: true });
		look(b, vec(0, lerp(-0.1, -0.35, down), 1), 0.85 * ease(t / 0.3));
		const wrist = b.root.clone().add(vec(0.14, 0.5, 0.78));
		b.reach("arm_L", b.at("hand_L").lerp(wrist, down), {
			rotation: b.R[B.hand_L].clone().slerp(reach.R[B.hand_L], down),
			pole: vec(0.8, -0.3, -0.6),
			lean: down,
		});
		ground(b, window(t, 0.12, 0.32, 0.6, 0.95));
	});
}
