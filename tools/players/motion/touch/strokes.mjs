// The attacking strokes, drawn again from keys: a real stride into the ball, the weight over the front knee, both arms
// through the line of the ball and a full finish that the batter holds for a moment and then comes out of.
// The bake had the front foot landing where it stood, the arms folding across the face within a tenth of a second of the
// ball, and the finish standing still. `swing.py` runs after this and settles the elbows, wrists and the way down.
import * as THREE from "three";
import { about, B, clamp, ease, quat, vec } from "./body.mjs";
import { ANKLE, ankleOver, BALL, clearTurf, follow, HEEL, look, sole, TRUNK } from "./moves.mjs";

const RAD = Math.PI / 180;
const [X, Y] = [vec(1, 0, 0), vec(0, 1, 0)];
const SIDES = ["L", "R"];
/** The bottom of the top hand and the top of the bottom one, down the handle. */
const HANDS = 0.118;

/** A curve through keys [time, value...] with no jump in speed or in acceleration, at rest at both ends. */
export function spline(keys) {
	const n = keys.length;
	const t = keys.map((k) => k[0]);
	const slopes = keys[0].slice(1).map((_, c) => {
		const y = keys.map((k) => k[c + 1]);
		const [a, b, d] = [new Array(n).fill(0), new Array(n).fill(1), new Array(n).fill(0)];
		const up = new Array(n).fill(0);
		for (let i = 1; i < n - 1; i++) {
			const [h0, h1] = [t[i] - t[i - 1], t[i + 1] - t[i]];
			a[i] = h1;
			b[i] = 2 * (h0 + h1);
			up[i] = h0;
			d[i] = 3 * ((h1 * (y[i] - y[i - 1])) / h0 + (h0 * (y[i + 1] - y[i])) / h1);
		}
		for (let i = 1; i < n; i++) {
			const m = a[i] / b[i - 1];
			b[i] -= m * up[i - 1];
			d[i] -= m * d[i - 1];
		}
		const s = new Array(n);
		s[n - 1] = d[n - 1] / b[n - 1];
		for (let i = n - 2; i >= 0; i--) s[i] = (d[i] - up[i] * s[i + 1]) / b[i];
		return s;
	});
	return (x) => {
		const at = clamp(x, t[0], t[n - 1]);
		let i = 0;
		while (i < n - 2 && at > t[i + 1]) i++;
		const h = t[i + 1] - t[i];
		const k = (at - t[i]) / h;
		const [p, q] = [keys[i], keys[i + 1]];
		return slopes.map(
			(m, c) =>
				p[c + 1] * (1 + 2 * k) * (1 - k) ** 2 +
				h * m[i] * k * (1 - k) ** 2 +
				q[c + 1] * k * k * (3 - 2 * k) +
				h * m[i + 1] * k * k * (k - 1),
		);
	};
}

/** Facing `yaw` from the bowler to the left, leaning `pitch` that way and `roll` to the right of it, in degrees. */
const tilted = ([yaw, pitch, roll]) => {
	const up = vec(-Math.tan(roll * RAD), 1, Math.tan(pitch * RAD)).normalize();
	return about(Y, yaw * RAD).multiply(quat().setFromUnitVectors(Y, up));
};
/** The same three numbers for a pose. */
export const tiltOf = (q) => {
	const yaw = 2 * Math.atan2(q.y, q.w);
	const up = Y.clone().applyQuaternion(q).applyAxisAngle(Y, -yaw);
	return [Math.atan2(Math.sin(yaw), Math.cos(yaw)) / RAD, Math.atan2(up.z, up.y) / RAD, Math.atan2(-up.x, up.y) / RAD];
};
const shoulders = (b) => b.at("upperarm_L").add(b.at("upperarm_R")).multiplyScalar(0.5);
const yawOf = (q) => about(Y, 2 * Math.atan2(q.y, q.w));

/** The way the blade faces through the keys of the toe: `face` at the ball, and then carried round with the bat and no
 * more, but for `roll` degrees round the handle where a key asks for it. Each key is [time, [toe], roll]. */
function blade(keys, hit, face) {
	const at = keys.findIndex(([t]) => t === hit);
	const toes = keys.map(([, toe]) => vec(...toe).normalize());
	const level = (f, toe) => f.addScaledVector(toe, -f.dot(toe)).normalize();
	const faces = [];
	faces[at] = level(vec(...face), toes[at]);
	const carry = (i, j) =>
		level(
			faces[i]
				.clone()
				.applyQuaternion(quat().setFromUnitVectors(toes[i], toes[j]))
				.applyAxisAngle(toes[j], ((keys[j][2] ?? 0) - (keys[i][2] ?? 0)) * RAD),
			toes[j],
		);
	for (let i = at + 1; i < keys.length; i++) faces[i] = carry(i - 1, i);
	for (let i = at - 1; i >= 0; i--) faces[i] = carry(i + 1, i);
	const f = spline(keys.map(([t], i) => [t, ...toes[i].toArray(), ...faces[i].toArray()]));
	return (t) => {
		const v = f(t);
		return turned(vec(...v.slice(0, 3)), vec(...v.slice(3)));
	};
}
/** The bat with its toe one way and its face another. */
function turned(toe, face) {
	const y = toe.clone().normalize();
	const z = face.clone().addScaledVector(y, -face.dot(y)).normalize();
	return quat().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vec().crossVectors(y, z), y, z));
}

/** Where a foot stands and when it goes. The first place is where the clip has it. */
function footwork(side, start, steps, heel) {
	const flat = (x, z, yaw) => {
		const turn = about(Y, yaw * RAD);
		return vec(x, ANKLE, z)
			.sub(ankleOver(side, BALL, vec(), turn))
			.setY(0);
	};
	const from = { mark: sole(start, side)[BALL].setY(0), yaw: tiltOf(start.R[B[`foot_${side}`]])[0] };
	const places = [from];
	for (const { x, z, yaw } of steps)
		places.push(x === undefined ? { mark: places.at(-1).mark, yaw } : { mark: flat(x, z, yaw), yaw });
	const up = spline(heel);
	return (t) => {
		let i = 0;
		while (i < steps.length && t >= steps[i].to) i++;
		const s = steps[i];
		const k = s ? clamp((t - s.from) / (s.to - s.from), 0, 1) : 0;
		const go = ease(k);
		const [a, c] = [places[i], places[i + 1] ?? places[i]];
		const lift = s && s.x !== undefined ? (s.lift ?? 0.07) * Math.sin(Math.PI * k ** 0.8) : 0;
		// The heel leaves first, and the boot comes down flat or a little on its heel.
		const tip = lift ? 26 * Math.sin(Math.PI * k ** 0.6) * (1 - k) : 0;
		const turn = about(Y, (a.yaw + (c.yaw - a.yaw) * go) * RAD).multiply(about(X, (up(t)[0] + tip) * RAD));
		const mark = a.mark.clone().lerp(c.mark, go).setY(lift);
		const to = ankleOver(side, BALL, mark, turn);
		to.y = Math.max(to.y, ankleOver(side, HEEL, mark, turn).y);
		return { to, turn, way: a.yaw + (c.yaw - a.yaw) * go };
	};
}

/** Draw a stroke. Everything starts as the clip does and ends as it does, `shift` further on.
 * `hips` [t, x, y, z]; `pelvis` and `chest` [t, yaw, pitch, roll]; `L` and `R` the steps of each foot, and `heels` how far
 * each is up. `hands`: from between the shoulders to between the gloves [t, left, up, ahead], as the chest faces.
 * `bat`: [t, toe direction, roll]. `eyes`: which way they look. `elbows`: which way each points, as the chest faces.
 * `home`: from when to when it goes over into the way the clip came out of the stroke, and `down` the same for the turn of
 * the bat where that is later. */
export function redraw(clip, plan) {
	const was = clip.clone();
	const first = was.frames[0];
	const end = was.frames.at(-1);
	const hit = clip.info.events.contact;
	const { home, down = home } = plan;
	const shift = vec(...plan.shift);
	const start = first.at("hips");
	const own = (bone) => tiltOf(first.R[B[bone]]);
	const hips = spline([[0, ...start.toArray()], ...plan.hips]);
	const pelvis = spline([[0, ...own("hips")], ...plan.pelvis]);
	const chest = spline([[0, ...own("chest")], ...plan.chest]);
	const face0 = (b) => yawOf(b.R[B.chest]).invert();
	const between = (b) =>
		b
			.at("socket_bat", vec(0, HANDS, 0))
			.sub(shoulders(b))
			.applyQuaternion(face0(b));
	const hands = spline([[0, ...between(first).toArray()], ...plan.hands]);
	const last = plan.bat.at(-1)[0];
	const swung = blade(plan.bat, plan.bat.find(([t]) => t === hit)[0], plan.face);
	const toe0 = plan.bat[0][0];
	const eyes = spline(plan.eyes);
	const elbows = Object.fromEntries(SIDES.map((s) => [s, spline(plan.elbows[s])]));
	const rest = (s) => {
		const p = end.at(`foot_${s}`).add(shift);
		return { x: p.x, z: p.z, yaw: tiltOf(end.R[B[`foot_${s}`]])[0] };
	};
	const feet = Object.fromEntries(
		SIDES.map((s) => [
			s,
			footwork(
				s,
				first,
				plan[s].map((x) => (x.home ? { ...x, ...rest(s), ...x.home } : x)),
				plan.heels[s],
			),
		]),
	);
	// The gloves sit on the handle as they do at the ball, until the bat comes down.
	const held = (b, s) => {
		const back = b.R[B.socket_bat].clone().invert();
		return [b.at(`hand_${s}`).sub(b.at("socket_bat")).applyQuaternion(back), back.multiply(b.R[B[`hand_${s}`]])];
	};
	const grips = Object.fromEntries(SIDES.map((s) => [s, held(was.event("contact"), s)]));
	const on = (t, [from, to] = home) => 1 - ease((t - from) / (to - from));
	const wanted = [];
	clip.each((b, t, i) => {
		const o = was.frames[i];
		const w = on(t);
		const at = o
			.at("hips")
			.add(shift)
			.lerp(vec(...hips(t)), w);
		b.root.set(at.x, 0, at.z);
		b.o[B.hips].set(0, at.y, 0);
		b.solve();
		const [p, c] = [tilted(pelvis(t)), tilted(chest(t))];
		b.set("hips", o.R[B.hips].clone().slerp(p, w));
		for (const [k, n] of TRUNK.entries()) b.set(n, o.R[B[n]].clone().slerp(p.clone().slerp(c, (k + 1) / 3), w));
		for (const s of SIDES) {
			b.q[B[`clavicle_${s}`]].copy(o.q[B[`clavicle_${s}`]]);
			b.o[B[`clavicle_${s}`]].copy(o.o[B[`clavicle_${s}`]]);
		}
		b.set("neck", o.R[B.neck].clone().slerp(b.R[B.chest].clone().slerp(yawOf(b.R[B.chest]), 0.4), w));
		b.set("head", o.R[B.head].clone().slerp(b.R[B.neck], w));
		look(b, vec(...eyes(t)), w * ease(0.35 + t / 0.12));
		wanted.push(Object.fromEntries(SIDES.map((s) => [s, feet[s](t).to])));
	});
	follow(clip, wanted);
	clip.each((b, t, i) => {
		const o = was.frames[i];
		const w = on(t);
		for (const s of SIDES) {
			const { to, turn, way } = feet[s](t);
			const hip = tiltOf(b.R[B.hips])[0];
			const knee = (way + (hip - way) * 0.35 + (s === "L" ? 8 : -8)) * RAD;
			b.reach(`leg_${s}`, to, { rotation: turn, pole: vec(Math.sin(knee), 0, Math.cos(knee)) });
		}
		// The bat, and then the gloves on it.
		const facing = yawOf(b.R[B.chest]);
		const place = vec(...hands(t)).applyQuaternion(facing);
		const other = between(o).applyQuaternion(facing);
		let q = swung(clamp(t, toe0, last));
		if (t < toe0) q = first.R[B.socket_bat].clone().slerp(q, ease(t / toe0));
		q.slerp(o.R[B.socket_bat], 1 - on(t, down));
		const mid = shoulders(b).add(place.lerp(other, 1 - w));
		const top = mid.sub(vec(0, HANDS, 0).applyQuaternion(q));
		for (const s of SIDES) {
			const [p0, r0] = held(o, s);
			const k = t < hit ? ease(t / 0.2) : w;
			const [p1, r1] = grips[s];
			const [off, r] = [p0.lerp(p1, k), r0.slerp(r1, k)];
			const pole = vec(...elbows[s](t)).applyQuaternion(facing);
			const away = o.at(`forearm_${s}`).sub(o.at(`upperarm_${s}`));
			b.reach(`arm_${s}`, off.applyQuaternion(q).add(top), {
				rotation: q.clone().multiply(r),
				pole: pole.lerp(away, 1 - w),
			});
		}
		b.q[B.socket_bat].copy(b.R[B.hand_L]).invert().multiply(q).normalize();
		b.o[B.socket_bat].copy(top).sub(b.at("hand_L")).applyQuaternion(b.R[B.hand_L].clone().invert());
	});
	return clearTurf(clip);
}

/** Which way the elbows point, as the chest faces: the front one leads, and goes up with the hands. */
const HIGH = {
	L: [
		[0, 0.5, -0.5, 0.6],
		[0.4, 0.75, -0.2, 0.4],
		[0.6, 0.8, 0.1, 0.3],
		[2.3, 0.8, -0.4, 0.3],
	],
	R: [
		[0, -0.6, -0.7, 0],
		[0.4, -0.3, -0.9, 0.2],
		[0.65, -0.7, -0.6, 0.1],
		[2.3, -0.6, -0.8, 0],
	],
};
/** For a stroke that ends round the batter's right side. */
const ROUND = {
	L: [
		[0, 0.5, -0.5, 0.6],
		[0.4, 0.6, -0.6, 0.4],
		[0.65, 0.3, -0.5, 0.8],
		[2.3, 0.8, -0.4, 0.3],
	],
	R: [
		[0, -0.6, -0.7, 0],
		[0.4, -0.6, -0.7, 0.2],
		[0.65, -0.9, -0.1, -0.2],
		[2.3, -0.6, -0.8, 0],
	],
};
/** The back heel comes up as the weight goes forward, turns on its toes and stays there through the finish. */
const BACK_HEEL = [
	[0, 2],
	[0.24, 6],
	[0.4, 30],
	[0.58, 52],
	[0.9, 56],
	[1.08, 50],
	[1.34, 12],
	[1.48, 0],
	[2.3, 0],
];
const FLAT = [
	[0, 0],
	[2.3, 0],
];
const KNEEL = [
	[0, 0],
	[0.12, 14],
	[0.27, 52],
	[0.4, 62],
	[1.05, 62],
	[1.4, 30],
	[1.6, 0],
	[2.3, 0],
];
/** Down on the back knee beside the ball. */
const DOWN = {
	hips: [
		[0.12, -0.04, 0.79, 0.08],
		[0.25, -0.1, 0.61, 0.18],
		[0.36, -0.12, 0.515, 0.22],
		[0.5, -0.12, 0.5, 0.22],
		[0.8, -0.12, 0.515, 0.2],
		[1.1, -0.12, 0.54, 0.19],
	],
	L: [
		{ from: 0.03, to: 0.22, x: -0.14, z: 0.72, yaw: -24 },
		{ from: 1.4, to: 1.75, home: {} },
	],
	R: [
		{ from: 0.1, to: 0.3, yaw: -36 },
		{ from: 1.2, to: 1.5, home: {} },
	],
	heels: { L: FLAT, R: KNEEL },
};

/** Hips and steps that go `x` metres further to leg, all of it by a quarter of a second in. */
const aside = ({ hips, L, R }, x) => ({
	hips: hips.map(([t, left, ...rest]) => [t, left + x * Math.min(1, t / 0.25), ...rest]),
	L: L.map((s) => (s.x === undefined ? s : { ...s, x: s.x + x })),
	R: R.map((s) => (s.x === undefined ? s : { ...s, x: s.x + x })),
});

export const PLANS = {
	drive_cover: {
		shift: [0.2, 0, 0.13],
		home: [1.0, 1.7],
		hips: [
			[0.13, -0.05, 0.82, 0.09],
			[0.28, -0.22, 0.795, 0.26],
			[0.4, -0.3, 0.825, 0.34],
			[0.55, -0.33, 0.87, 0.4],
			[0.8, -0.34, 0.89, 0.43],
			[1.2, -0.32, 0.867, 0.39],
		],
		pelvis: [
			[0.15, -90, 14, 0],
			[0.29, -78, 14, -4],
			[0.4, -63, 11, -3],
			[0.55, -44, 7, 3],
			[0.8, -31, 1, 5],
			[1.2, -29, 2, 4],
		],
		chest: [
			[0.14, -99, 40, -18],
			[0.28, -86, 40, -14],
			[0.4, -62, 31, -3],
			[0.5, -47, 26, 7],
			[0.68, -28, 8, 11],
			[0.95, -18, -1, 9],
			[1.25, -21, 2, 8],
		],
		L: [
			{ from: 0.05, to: 0.28, x: -0.46, z: 0.72, yaw: -50 },
			{ from: 1.5, to: 1.8, home: {} },
		],
		R: [
			{ from: 0.4, to: 0.62, x: -0.16, z: -0.25, yaw: -52, lift: 0.015 },
			{ from: 1.12, to: 1.45, home: {} },
		],
		heels: { L: FLAT, R: BACK_HEEL },
		hands: [
			[0.16, -0.27, -0.27, 0.13],
			[0.27, -0.2, -0.33, 0.12],
			[0.4, 0.2, -0.28, 0.28],
			[0.47, 0.27, -0.1, 0.34],
			[0.55, 0.21, 0.09, 0.37],
			[0.7, 0.13, 0.21, 0.32],
			[0.95, 0.11, 0.24, 0.28],
			[1.25, 0.12, 0.19, 0.3],
		],
		face: [-0.68, 0, 0.73],
		bat: [
			[0.2, [-0.45, 0.8, -0.4]],
			[0.3, [-0.3, 0.1, -0.95]],
			[0.4, [-0.2, -0.95, -0.22]],
			[0.45, [-0.3, -0.66, 0.69]],
			[0.5, [-0.42, 0.02, 0.91]],
			[0.57, [-0.34, 0.66, 0.67]],
			[0.7, [-0.08, 0.98, 0.17]],
			[0.95, [0.1, 0.94, -0.3]],
			[1.25, [0.1, 0.98, -0.17]],
		],
		eyes: [
			[0, -0.25, -0.35, 1],
			[0.25, -0.3, -0.7, 0.8],
			[0.4, -0.35, -1, 0.5],
			[0.5, -0.45, -0.9, 0.6],
			[0.72, -0.75, -0.1, 0.75],
			[1.3, -0.75, 0.02, 0.72],
		],
		elbows: HIGH,
	},
	drive_straight: {
		shift: [0.06, 0, 0.13],
		home: [1.0, 1.7],
		hips: [
			[0.13, -0.02, 0.815, 0.1],
			[0.28, -0.08, 0.795, 0.28],
			[0.4, -0.11, 0.825, 0.37],
			[0.55, -0.12, 0.87, 0.43],
			[0.8, -0.11, 0.885, 0.46],
			[1.2, -0.1, 0.862, 0.42],
		],
		pelvis: [
			[0.15, -89, 15, 0],
			[0.29, -74, 14, -5],
			[0.4, -56, 10, -4],
			[0.55, -36, 6, 2],
			[0.8, -20, 0, 5],
			[1.2, -18, 2, 4],
		],
		chest: [
			[0.14, -100, 41, -18],
			[0.28, -84, 40, -15],
			[0.4, -57, 30, -4],
			[0.5, -38, 24, 6],
			[0.68, -16, 6, 10],
			[0.95, -4, -3, 8],
			[1.25, -7, 0, 7],
		],
		L: [
			{ from: 0.05, to: 0.28, x: -0.17, z: 0.78, yaw: -46 },
			{ from: 1.5, to: 1.8, home: {} },
		],
		R: [
			{ from: 0.4, to: 0.62, x: -0.13, z: -0.24, yaw: -44, lift: 0.015 },
			{ from: 1.12, to: 1.45, home: {} },
		],
		heels: { L: FLAT, R: BACK_HEEL },
		hands: [
			[0.16, -0.27, -0.27, 0.13],
			[0.27, -0.2, -0.33, 0.13],
			[0.4, 0.2, -0.28, 0.29],
			[0.47, 0.24, -0.04, 0.39],
			[0.55, 0.16, 0.16, 0.37],
			[0.7, 0.1, 0.24, 0.31],
			[0.95, 0.1, 0.25, 0.27],
			[1.25, 0.11, 0.2, 0.29],
		],
		face: [-0.1, 0, 0.99],
		bat: [
			[0.2, [-0.45, 0.8, -0.4]],
			[0.3, [-0.2, 0.1, -0.97]],
			[0.4, [-0.07, -0.97, -0.22]],
			[0.45, [-0.08, -0.66, 0.75]],
			[0.5, [-0.1, 0.02, 0.99]],
			[0.57, [-0.08, 0.66, 0.75]],
			[0.7, [0.02, 0.98, 0.15]],
			[0.95, [0.12, 0.94, -0.3]],
			[1.25, [0.1, 0.98, -0.16]],
		],
		eyes: [
			[0, -0.2, -0.35, 1],
			[0.25, -0.2, -0.7, 0.8],
			[0.4, -0.12, -1, 0.55],
			[0.5, -0.12, -0.8, 0.7],
			[0.72, -0.08, -0.08, 1],
			[1.3, -0.08, 0.02, 1],
		],
		elbows: HIGH,
	},
	drive_on: {
		shift: [0.12, 0, 0.12],
		home: [1.0, 1.7],
		hips: [
			[0.13, 0, 0.815, 0.1],
			[0.28, -0.03, 0.795, 0.27],
			[0.4, -0.03, 0.825, 0.36],
			[0.55, -0.02, 0.87, 0.42],
			[0.8, -0.02, 0.89, 0.45],
			[1.2, -0.02, 0.862, 0.41],
		],
		pelvis: [
			[0.15, -86, 15, 0],
			[0.29, -66, 14, -4],
			[0.4, -44, 10, -3],
			[0.55, -20, 6, 2],
			[0.8, 0, 1, 5],
			[1.2, 2, 2, 4],
		],
		chest: [
			[0.14, -98, 41, -17],
			[0.28, -78, 40, -13],
			[0.4, -46, 30, -3],
			[0.5, -20, 23, 6],
			[0.68, 8, 7, 9],
			[0.95, 22, -1, 7],
			[1.25, 18, 1, 7],
		],
		L: [
			{ from: 0.05, to: 0.28, x: -0.06, z: 0.78, yaw: -30 },
			{ from: 1.5, to: 1.8, home: {} },
		],
		R: [
			{ from: 0.4, to: 0.62, x: -0.13, z: -0.24, yaw: -32, lift: 0.015 },
			{ from: 1.12, to: 1.45, home: {} },
		],
		heels: { L: FLAT, R: BACK_HEEL },
		hands: [
			[0.16, -0.27, -0.27, 0.13],
			[0.27, -0.2, -0.33, 0.13],
			[0.4, 0.18, -0.28, 0.3],
			[0.47, 0.21, -0.09, 0.38],
			[0.55, 0.15, 0.1, 0.39],
			[0.7, 0.1, 0.2, 0.32],
			[0.9, 0.12, 0.23, 0.27],
			[1.25, 0.13, 0.12, 0.28],
		],
		face: [0.26, 0, 0.965],
		bat: [
			[0.2, [-0.45, 0.8, -0.4]],
			[0.3, [-0.3, 0.1, -0.95]],
			[0.4, [-0.07, -0.97, -0.22]],
			[0.45, [0.08, -0.66, 0.75]],
			[0.5, [0.17, 0.02, 0.985]],
			[0.57, [0.18, 0.66, 0.73]],
			[0.7, [0.18, 0.97, 0.12]],
			[0.95, [0.1, 0.94, -0.32]],
			[1.25, [0.1, 0.98, -0.18]],
		],
		eyes: [
			[0, -0.2, -0.35, 1],
			[0.25, -0.15, -0.7, 0.8],
			[0.4, 0, -1, 0.55],
			[0.5, 0.12, -0.8, 0.7],
			[0.72, 0.4, -0.08, 0.9],
			[1.3, 0.42, 0.02, 0.9],
		],
		elbows: HIGH,
	},
	loft_straight: {
		shift: [0.12, 0, 0.36],
		home: [1.08, 1.75],
		hips: [
			[0.13, -0.02, 0.8, 0.09],
			[0.28, -0.07, 0.785, 0.27],
			[0.4, -0.11, 0.83, 0.37],
			[0.52, -0.12, 0.905, 0.43],
			[0.75, -0.12, 0.945, 0.46],
			[1.3, -0.11, 0.9, 0.41],
		],
		pelvis: [
			[0.15, -90, 14, 2],
			[0.28, -72, 12, -1],
			[0.4, -40, 5, 3],
			[0.52, -14, -2, 6],
			[0.75, 10, -7, 7],
			[1.3, 14, -6, 5],
		],
		chest: [
			[0.14, -104, 40, -14],
			[0.28, -86, 36, -8],
			[0.4, -50, 24, 8],
			[0.5, -20, 8, 13],
			[0.65, 10, -9, 12],
			[0.95, 26, -14, 8],
			[1.3, 24, -12, 7],
		],
		L: [
			{ from: 0.04, to: 0.27, x: -0.1, z: 0.8, yaw: -42 },
			{ from: 1.52, to: 1.82, home: {} },
		],
		R: [
			{ from: 0.38, to: 0.6, x: -0.12, z: -0.2, yaw: -30, lift: 0.015 },
			{ from: 1.16, to: 1.5, home: {} },
		],
		heels: { L: FLAT, R: BACK_HEEL },
		hands: [
			[0.16, -0.3, -0.2, 0.12],
			[0.27, -0.24, -0.28, 0.14],
			[0.4, 0.18, -0.29, 0.37],
			[0.46, 0.2, -0.08, 0.46],
			[0.53, 0.12, 0.18, 0.43],
			[0.65, 0.1, 0.33, 0.27],
			[0.85, 0.15, 0.32, 0.18],
			[1.3, 0.17, 0.2, 0.19],
		],
		face: [0, 0.2, 0.98],
		bat: [
			[0.2, [-0.4, 0.82, -0.42]],
			[0.3, [-0.2, 0.15, -0.97]],
			[0.4, [-0.02, -0.98, 0.16]],
			[0.44, [-0.1, -0.62, 0.78]],
			[0.48, [-0.2, 0.05, 0.98]],
			[0.54, [-0.16, 0.8, 0.57]],
			[0.64, [0.16, 0.87, -0.47]],
			[0.85, [0.36, 0.42, -0.83]],
			[1.3, [0.44, 0.24, -0.86]],
		],
		eyes: [
			[0, -0.2, -0.35, 1],
			[0.25, -0.15, -0.7, 0.8],
			[0.4, -0.05, -0.95, 0.7],
			[0.5, 0, -0.5, 0.9],
			[0.75, 0, 0.3, 1],
			[1.3, 0, 0.42, 1],
		],
		elbows: HIGH,
	},
	loft_cover: {
		shift: [0.18, 0, 0.3],
		home: [1.08, 1.75],
		hips: [
			[0.13, -0.05, 0.8, 0.09],
			[0.28, -0.25, 0.795, 0.23],
			[0.4, -0.35, 0.85, 0.32],
			[0.52, -0.38, 0.91, 0.37],
			[0.75, -0.39, 0.94, 0.4],
			[1.3, -0.36, 0.9, 0.36],
		],
		pelvis: [
			[0.15, -92, 14, 2],
			[0.28, -78, 12, -1],
			[0.4, -54, 5, 3],
			[0.52, -34, -2, 6],
			[0.75, -14, -7, 7],
			[1.3, -10, -6, 5],
		],
		chest: [
			[0.14, -105, 40, -14],
			[0.28, -90, 36, -8],
			[0.4, -62, 24, 8],
			[0.5, -38, 8, 13],
			[0.65, -12, -8, 12],
			[0.95, 4, -13, 8],
			[1.3, 3, -11, 7],
		],
		L: [
			{ from: 0.04, to: 0.27, x: -0.5, z: 0.7, yaw: -54 },
			{ from: 1.52, to: 1.82, home: {} },
		],
		R: [
			{ from: 0.38, to: 0.6, x: -0.16, z: -0.22, yaw: -44, lift: 0.015 },
			{ from: 1.16, to: 1.5, home: {} },
		],
		heels: { L: FLAT, R: BACK_HEEL },
		hands: [
			[0.16, -0.3, -0.2, 0.12],
			[0.27, -0.24, -0.28, 0.14],
			[0.4, 0.18, -0.27, 0.37],
			[0.46, 0.2, -0.07, 0.46],
			[0.53, 0.12, 0.18, 0.43],
			[0.65, 0.1, 0.33, 0.27],
			[0.85, 0.15, 0.32, 0.18],
			[1.3, 0.17, 0.2, 0.19],
		],
		face: [-0.64, 0.18, 0.75],
		bat: [
			[0.2, [-0.4, 0.82, -0.42]],
			[0.3, [-0.2, 0.15, -0.97]],
			[0.4, [-0.26, -0.95, 0.12]],
			[0.44, [-0.48, -0.62, 0.62]],
			[0.48, [-0.64, 0.05, 0.77]],
			[0.54, [-0.4, 0.8, 0.46]],
			[0.64, [0.16, 0.88, -0.45]],
			[0.85, [0.4, 0.42, -0.81]],
			[1.3, [0.48, 0.24, -0.84]],
		],
		eyes: [
			[0, -0.25, -0.35, 1],
			[0.25, -0.3, -0.7, 0.8],
			[0.4, -0.4, -0.95, 0.6],
			[0.5, -0.6, -0.5, 0.7],
			[0.75, -0.7, 0.3, 0.75],
			[1.3, -0.7, 0.4, 0.75],
		],
		elbows: HIGH,
	},
	scoop: {
		shift: [0, 0, 0.1],
		home: [1.05, 1.75],
		...DOWN,
		pelvis: [
			[0.13, -68, 14, 1],
			[0.27, -46, 13, 0],
			[0.4, -28, 9, 0],
			[0.55, -14, 3, 2],
			[0.8, 0, -2, 4],
			[1.1, 0, 0, 3],
		],
		chest: [
			[0.13, -78, 46, -14],
			[0.27, -48, 44, -6],
			[0.4, -26, 37, 0],
			[0.5, -6, 22, 5],
			[0.65, 22, 4, 8],
			[0.9, 38, -4, 7],
			[1.1, 36, 0, 6],
		],
		hands: [
			[0.08, -0.24, -0.29, 0.16],
			[0.17, -0.18, -0.27, 0.25],
			[0.27, -0.07, -0.29, 0.37],
			[0.4, 0.02, -0.2, 0.4],
			[0.46, 0.05, -0.06, 0.4],
			[0.54, 0.08, 0.1, 0.36],
			[0.68, 0.14, 0.2, 0.26],
			[0.88, 0.18, 0.2, 0.2],
			[1.1, 0.17, 0.1, 0.23],
		],
		face: [0.1, 0.99, -0.06],
		bat: [
			[0.07, [-0.62, 0.3, -0.72], -65],
			[0.16, [-0.36, -0.9, -0.2], -40],
			[0.25, [-0.36, -0.66, 0.66], -18],
			[0.33, [-0.3, -0.28, 0.91], -5],
			[0.4, [-0.22, 0.06, 0.97]],
			[0.45, [-0.06, 0.62, 0.78]],
			[0.51, [0.08, 0.99, 0.1]],
			[0.6, [0.2, 0.8, -0.56]],
			[0.8, [0.3, 0.48, -0.82]],
			[1.1, [0.36, 0.42, -0.83]],
		],
		eyes: [
			[0, -0.2, -0.35, 1],
			[0.25, -0.1, -0.7, 0.8],
			[0.4, 0, -0.7, 0.8],
			[0.5, 0.1, -0.1, 1],
			[0.68, 0.7, 0.55, 0.6],
			[0.9, 0.95, 0.6, 0.1],
			[1.1, 0.95, 0.5, 0.15],
		],
		elbows: {
			L: HIGH.L,
			R: [
				[0, -0.6, -0.7, 0],
				[0.1, -0.85, -0.5, -0.2],
				[0.4, -0.3, -0.9, 0.2],
				[0.65, -0.7, -0.6, 0.1],
				[2.3, -0.6, -0.8, 0],
			],
		},
	},
	ramp: {
		shift: [0, 0, 0],
		home: [1.05, 1.7],
		hips: [
			[0.13, -0.03, 0.83, -0.07],
			[0.26, -0.06, 0.85, -0.15],
			[0.4, -0.08, 0.895, -0.17],
			[0.55, -0.08, 0.9, -0.18],
			[0.8, -0.08, 0.885, -0.18],
			[1.1, -0.08, 0.875, -0.16],
		],
		pelvis: [
			[0.13, -78, 10, 4],
			[0.26, -68, 5, 3],
			[0.4, -60, -2, 5],
			[0.55, -57, -7, 7],
			[0.8, -55, -8, 7],
			[1.1, -54, -4, 5],
		],
		chest: [
			[0.13, -90, 36, -10],
			[0.26, -74, 22, 0],
			[0.4, -62, 8, 7],
			[0.55, -56, -8, 12],
			[0.8, -52, -14, 13],
			[1.1, -52, -6, 9],
		],
		L: [
			{ from: 0.16, to: 0.36, x: -0.12, z: 0.36, yaw: -54 },
			{ from: 1.4, to: 1.7, home: {} },
		],
		R: [
			{ from: 0.03, to: 0.22, x: -0.15, z: -0.5, yaw: -80 },
			{ from: 1.15, to: 1.45, home: {} },
		],
		heels: {
			L: [
				[0, 0],
				[0.36, 0],
				[0.6, 14],
				[0.9, 14],
				[1.2, 0],
				[2.3, 0],
			],
			R: FLAT,
		},
		hands: [
			[0.1, -0.26, -0.27, 0.15],
			[0.2, -0.2, -0.2, 0.24],
			[0.3, -0.06, -0.06, 0.34],
			[0.4, 0.04, 0.02, 0.36],
			[0.47, 0.06, 0.1, 0.34],
			[0.58, 0.02, 0.21, 0.31],
			[0.8, -0.03, 0.27, 0.27],
			[1.1, -0.04, 0.12, 0.28],
		],
		face: [-0.05, 0.8, -0.6],
		bat: [
			[0.1, [-0.5, 0.35, -0.78], -100],
			[0.19, [-0.4, -0.9, -0.2], -65],
			[0.27, [-0.5, -0.6, 0.62], -30],
			[0.34, [-0.5, -0.06, 0.86], -8],
			[0.4, [-0.5, 0.43, 0.75]],
			[0.46, [-0.56, 0.77, 0.31]],
			[0.55, [-0.42, 0.9, -0.14]],
			[0.75, [-0.18, 0.85, -0.5]],
			[1.1, [-0.25, 0.92, -0.3]],
		],
		eyes: [
			[0, -0.2, -0.25, 1],
			[0.25, -0.35, -0.2, 0.9],
			[0.4, -0.6, -0.15, 0.7],
			[0.5, -0.8, 0.25, 0.4],
			[0.7, -0.95, 0.55, -0.1],
			[1.1, -0.95, 0.5, -0.1],
		],
		elbows: {
			L: [
				[0, 0.5, -0.5, 0.6],
				[0.4, 0.7, -0.5, 0.4],
				[0.7, 0.75, -0.3, 0.3],
				[2.3, 0.8, -0.4, 0.3],
			],
			R: ROUND.R,
		},
	},
	reverse_sweep: {
		shift: [0, 0, 0.1],
		home: [1.05, 1.75],
		down: [1.38, 1.85],
		...DOWN,
		...aside(DOWN, -0.125),
		pelvis: [
			[0.13, -60, 16, 2],
			[0.27, -26, 16, 0],
			[0.4, -20, 12, -2],
			[0.55, -34, 8, -2],
			[0.8, -46, 4, -1],
			[1.1, -44, 6, 0],
		],
		chest: [
			[0.13, -74, 42, -10],
			[0.26, -26, 37, -2],
			[0.33, -10, 34, 0],
			[0.4, -24, 32, -2],
			[0.5, -60, 22, -5],
			[0.66, -92, 8, -6],
			[0.9, -104, 0, -4],
			[1.1, -98, 6, -3],
		],
		hands: [
			[0.13, -0.22, -0.24, 0.24],
			[0.24, 0.12, -0.15, 0.42],
			[0.32, 0.11, -0.25, 0.42],
			[0.4, 0.02, -0.24, 0.48],
			[0.47, -0.1, -0.12, 0.46],
			[0.56, -0.18, 0.06, 0.38],
			[0.7, -0.22, 0.17, 0.26],
			[0.9, -0.22, 0.18, 0.22],
			[1.1, -0.2, 0.1, 0.24],
		],
		face: [-1, 0, 0],
		bat: [
			[0.13, [-0.42, 0.88, 0.2]],
			[0.2, [0.05, 0.98, 0.1]],
			[0.27, [0.68, 0.68, 0.25]],
			[0.33, [0.85, 0.08, 0.55]],
			[0.4, [0.02, -0.3, 0.95]],
			[0.45, [-0.62, 0.02, 0.78]],
			[0.51, [-0.92, 0.35, 0.12]],
			[0.6, [-0.5, 0.75, -0.45]],
			[0.78, [0, 0.6, -0.8]],
			[1.08, [-0.1, 0.7, -0.7]],
			[1.32, [-0.5, 0.8, 0.3], 40],
			[1.55, [-0.1, 0, 0.99], 95],
		],
		eyes: [
			[0, -0.2, -0.35, 1],
			[0.25, -0.1, -0.7, 0.8],
			[0.4, -0.25, -0.75, 0.75],
			[0.5, -0.6, -0.5, 0.6],
			[0.7, -1, -0.05, 0.1],
			[1.1, -1, 0, 0.1],
		],
		elbows: ROUND,
	},
	switch_hit: {
		shift: [0, 0, 0.05],
		home: [1.15, 1.8],
		hips: [
			[0.1, -0.068, 0.845, 0.03],
			[0.2, -0.126, 0.84, 0.08],
			[0.3, -0.17, 0.815, 0.12],
			[0.4, -0.19, 0.84, 0.17],
			[0.52, -0.21, 0.9, 0.21],
			[0.75, -0.22, 0.93, 0.22],
			[1.2, -0.23, 0.92, 0.2],
		],
		pelvis: [
			[0.12, -48, 14, 3],
			[0.24, 24, 14, 0],
			[0.31, 34, 13, -2],
			[0.4, 14, 8, -4],
			[0.52, -22, 1, -6],
			[0.75, -50, -5, -6],
			[1.2, -52, -3, -4],
		],
		chest: [
			[0.12, -62, 36, -8],
			[0.24, 24, 32, 2],
			[0.31, 38, 30, 2],
			[0.4, 10, 25, -6],
			[0.5, -34, 10, -12],
			[0.66, -74, -6, -11],
			[0.95, -92, -12, -7],
			[1.2, -88, -9, -6],
		],
		L: [
			{ from: 0.02, to: 0.25, x: -0.07, z: -0.17, yaw: 62, lift: 0.09 },
			{ from: 0.38, to: 0.6, x: -0.09, z: -0.1, yaw: 0, lift: 0.015 },
			{ from: 1.16, to: 1.5, home: {} },
		],
		R: [
			{ from: 0.02, to: 0.25, x: -0.27, z: 0.36, yaw: 38, lift: 0.08 },
			{ from: 1.6, to: 1.95, home: {} },
		],
		heels: {
			L: [
				[0, 0],
				[0.26, 4],
				[0.4, 28],
				[0.6, 50],
				[0.9, 54],
				[1.2, 46],
				[1.45, 10],
				[1.6, 0],
				[2.3, 0],
			],
			R: FLAT,
		},
		hands: [
			[0.12, -0.12, -0.2, 0.26],
			[0.22, 0.18, -0.16, 0.26],
			[0.3, 0.2, -0.24, 0.26],
			[0.4, -0.18, -0.28, 0.36],
			[0.46, -0.16, -0.08, 0.44],
			[0.54, -0.12, 0.16, 0.4],
			[0.68, -0.13, 0.3, 0.25],
			[0.88, -0.17, 0.28, 0.17],
			[1.2, -0.17, 0.16, 0.2],
		],
		face: [-0.95, 0.12, 0.2],
		bat: [
			[0.12, [-0.4, 0.88, -0.1]],
			[0.2, [0.2, 0.92, -0.3]],
			[0.28, [0.55, 0.66, -0.5]],
			[0.34, [0.9, 0.05, -0.05]],
			[0.4, [-0.04, -0.48, 0.87]],
			[0.44, [-0.56, -0.18, 0.8]],
			[0.49, [-0.92, 0.25, 0.28]],
			[0.56, [-0.72, 0.66, -0.2]],
			[0.68, [-0.2, 0.7, -0.68]],
			[0.9, [0.1, 0.4, -0.9]],
			[1.2, [0.02, 0.5, -0.86]],
		],
		eyes: [
			[0, -0.1, -0.3, 1],
			[0.25, 0, -0.6, 0.9],
			[0.4, -0.1, -0.75, 0.8],
			[0.5, -0.5, -0.3, 0.8],
			[0.72, -0.9, 0.3, 0.4],
			[1.2, -0.92, 0.36, 0.36],
		],
		elbows: {
			L: ROUND.L,
			R: [
				[0, -0.6, -0.7, 0],
				[0.25, -0.7, -0.5, 0.4],
				[0.4, -0.75, -0.3, 0.4],
				[0.6, -0.8, 0.1, 0.3],
				[2.3, -0.6, -0.8, 0],
			],
		},
	},
	sweep: {
		shift: [0, 0, 0.12],
		home: [1.05, 1.75],
		down: [1.6, 2.15],
		...DOWN,
		pelvis: [
			[0.13, -66, 16, 5],
			[0.27, -40, 15, 6],
			[0.4, -20, 11, 6],
			[0.55, 4, 7, 5],
			[0.8, 18, 3, 4],
			[1.1, 16, 5, 4],
		],
		chest: [
			[0.13, -82, 42, -14],
			[0.27, -62, 38, -2],
			[0.4, -30, 31, 5],
			[0.5, 6, 23, 6],
			[0.66, 38, 10, 5],
			[0.9, 50, 3, 4],
			[1.1, 46, 6, 4],
		],
		hands: [
			[0.13, -0.26, -0.24, 0.16],
			[0.26, -0.2, -0.33, 0.24],
			[0.4, 0.02, -0.235, 0.44],
			[0.47, 0.12, -0.12, 0.45],
			[0.56, 0.18, 0.04, 0.38],
			[0.7, 0.22, 0.14, 0.27],
			[0.9, 0.23, 0.14, 0.23],
			[1.1, 0.21, 0.08, 0.26],
		],
		face: [0.94, -0.2, 0.25],
		bat: [
			[0.16, [-0.6, 0.78, -0.2]],
			[0.27, [-0.8, 0.5, -0.3]],
			[0.34, [-0.95, -0.02, 0.3]],
			[0.4, [-0.2, -0.42, 0.88]],
			[0.45, [0.5, -0.12, 0.86]],
			[0.51, [0.92, 0.22, 0.3]],
			[0.6, [0.7, 0.62, -0.35]],
			[0.78, [0.2, 0.6, -0.78]],
			[1.1, [0.25, 0.7, -0.67]],
			[1.34, [0.4, 0.85, 0.34], -75],
			[1.6, [0.12, -0.15, 0.98], -165],
		],
		eyes: [
			[0, -0.2, -0.35, 1],
			[0.25, -0.1, -0.7, 0.8],
			[0.4, 0, -0.75, 0.75],
			[0.5, 0.4, -0.5, 0.7],
			[0.7, 0.95, -0.05, 0.3],
			[1.1, 0.95, 0, 0.3],
		],
		elbows: {
			L: [
				[0, 0.5, -0.5, 0.6],
				[0.4, 0.5, -0.7, 0.4],
				[0.65, 0.6, -0.6, 0.4],
				[2.3, 0.8, -0.4, 0.3],
			],
			R: HIGH.R,
		},
	},
};
