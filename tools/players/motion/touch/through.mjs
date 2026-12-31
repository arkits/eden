// Finds what of a player is inside something else of theirs in a pose, on the finished meshes: how deep the worst point
// is, and the way out of there.
import { B, vec } from "./body.mjs";
import { dressed, picked, posed, worn } from "./meshes.mjs";

/** How often a shell goes round a point: about 1 inside and 0 outside, also when the shell has holes in it. */
function winding(P, index, x, y, z) {
	let sum = 0;
	for (let i = 0; i < index.length; i += 3) {
		const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
		const ax = P[a] - x;
		const ay = P[a + 1] - y;
		const az = P[a + 2] - z;
		const bx = P[b] - x;
		const by = P[b + 1] - y;
		const bz = P[b + 2] - z;
		const cx = P[c] - x;
		const cy = P[c + 1] - y;
		const cz = P[c + 2] - z;
		const la = Math.sqrt(ax * ax + ay * ay + az * az);
		const lb = Math.sqrt(bx * bx + by * by + bz * bz);
		const lc = Math.sqrt(cx * cx + cy * cy + cz * cz);
		const det = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
		const den =
			la * lb * lc +
			(ax * bx + ay * by + az * bz) * lc +
			(bx * cx + by * cy + bz * cz) * la +
			(cx * ax + cy * ay + cz * az) * lb;
		sum += Math.atan2(det, den);
	}
	return sum / (2 * Math.PI);
}
const [ab, ac, ap] = [vec(), vec(), vec()];
/** From a point to the nearest one of a triangle. */
function toTriangle(P, a, b, c, x, y, z, out) {
	ab.set(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]);
	ac.set(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]);
	ap.set(x - P[a], y - P[a + 1], z - P[a + 2]);
	const [d1, d2] = [ab.dot(ap), ac.dot(ap)];
	const [aa, bb, cc] = [ab.lengthSq(), ab.dot(ac), ac.lengthSq()];
	const den = aa * cc - bb * bb;
	let v = den > 1e-14 ? (cc * d1 - bb * d2) / den : 0;
	let w = den > 1e-14 ? (aa * d2 - bb * d1) / den : 0;
	if (v < 0 || w < 0 || v + w > 1) {
		// On one of the edges, whichever is nearest.
		const clip = (k) => Math.min(1, Math.max(0, k));
		const onB = clip(d1 / aa);
		const onC = clip(d2 / cc);
		const bc = aa - 2 * bb + cc;
		const far = clip((aa - bb - d1 + d2) / bc);
		const tries = [
			[onB, 0],
			[0, onC],
			[1 - far, far],
		];
		let best = Number.POSITIVE_INFINITY;
		for (const [i, j] of tries) {
			const d = out.copy(ab).multiplyScalar(i).addScaledVector(ac, j).sub(ap).lengthSq();
			if (d < best) [best, v, w] = [d, i, j];
		}
	}
	return out.copy(ab).multiplyScalar(v).addScaledVector(ac, w).sub(ap);
}
const near = vec();
function nearest(P, index, x, y, z, way) {
	let best = Number.POSITIVE_INFINITY;
	for (let i = 0; i < index.length; i += 3) {
		const a = index[i] * 3;
		const d = Math.hypot(P[a] - x, P[a + 1] - y, P[a + 2] - z);
		// No triangle of these meshes is longer than this.
		if (d > best + 0.08) continue;
		const far = toTriangle(P, a, index[i + 1] * 3, index[i + 2] * 3, x, y, z, near).length();
		if (far < best) {
			best = far;
			way.copy(near);
		}
	}
	return best;
}

/** Whether a point is within `r` of a line. */
function beside([a, b, r], x, y, z) {
	const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
	const k = Math.min(
		1,
		Math.max(0, ((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / (dx * dx + dy * dy + dz * dz)),
	);
	return (a.x + dx * k - x) ** 2 + (a.y + dy * k - y) ** 2 + (a.z + dz * k - z) ** 2 < r * r;
}

/** The deepest of some points inside a shell. `tubes` is roughly where it is. */
function deepest(points, which, step, P, index, tubes) {
	let worst;
	const way = vec();
	const count = which ? which.length : points.length / 3;
	for (let q = 0; q < count; q += step) {
		const i = (which ? which[q] : q) * 3;
		const [x, y, z] = [points[i], points[i + 1], points[i + 2]];
		if (!tubes.some((t) => beside(t, x, y, z)) || winding(P, index, x, y, z) < 0.5) continue;
		const deep = nearest(P, index, x, y, z, way);
		if (!worst || deep > worst.deep) worst = { deep, at: vec(x, y, z), way: way.clone().normalize() };
	}
	return worst;
}

const SECTORS = 24;
const ROW = 0.02;
/** A pad is a thick shell with straps, open at the back. Whatever is nearer the bone than its outside is in it. */
function strapped(body, s, points) {
	const at = (n) => body.at(`${n}_${s}`);
	return [
		["thigh", "shin"],
		["shin", "foot"],
	].map(([bone, end]) => {
		const a = at(bone);
		const d = at(end).sub(a);
		const long = d.length();
		d.divideScalar(long);
		const z = vec(0, 0, 1).applyQuaternion(body.R[B[`${bone}_${s}`]]);
		z.addScaledVector(d, -z.dot(d)).normalize();
		const x = vec().crossVectors(d, z);
		const rows = Math.ceil(long / ROW);
		const out = new Float32Array(rows * SECTORS);
		const rel = vec();
		const cell = (px, py, pz) => {
			rel.set(px - a.x, py - a.y, pz - a.z);
			const t = rel.dot(d);
			if (t < 0 || t >= long) return;
			const [u, v] = [rel.dot(x), rel.dot(z)];
			const r = Math.hypot(u, v);
			if (r > 0.2) return;
			const turn = Math.floor((Math.atan2(u, v) / (2 * Math.PI) + 1) * SECTORS) % SECTORS;
			return { r, k: Math.min(rows - 1, Math.floor(t / ROW)) * SECTORS + turn, u, v };
		};
		for (let i = 0; i < points.length; i += 3) {
			const c = cell(points[i], points[i + 1], points[i + 2]);
			if (c) out[c.k] = Math.max(out[c.k], c.r);
		}
		return (px, py, pz) => {
			const c = cell(px, py, pz);
			if (!c || out[c.k] <= c.r) return;
			const way = x.clone().multiplyScalar(c.u).addScaledVector(z, c.v).normalize();
			return { deep: out[c.k] - c.r, at: vec(px, py, pz), way };
		};
	});
}
function inPad(points, which, step, pad) {
	let worst;
	const count = which ? which.length : points.length / 3;
	for (let q = 0; q < count; q += step) {
		const i = (which ? which[q] : q) * 3;
		for (const part of pad) {
			const hit = part(points[i], points[i + 1], points[i + 2]);
			if (hit && (!worst || hit.deep > worst.deep)) worst = hit;
		}
	}
	return worst;
}

const TRUNK = /^(hips|spine|spine2|chest|neck|thigh)/;
/** What of a pose is through what: `mine` is on the bones of one limb, `theirs` belongs to another or to the clothes.
 * `gear` is Pad for a batter, KeeperPad for a keeper, and nothing for the rest. `legs` and `arms` say what to look at. */
export function through(b, gear, build, { legs = true, arms = true } = {}) {
	const pose = dressed(b, Boolean(gear));
	const { body } = pose;
	const at = (n) => body.at(n);
	const out = [];
	const put = (mine, theirs, hit) => {
		if (hit && hit.deep > 0.002) out.push({ mine, theirs, ...hit });
	};
	const trousers = worn("Trousers", gear ? ["padded"] : [], build);
	const cloth = posed(trousers, pose);
	const pads = gear && Object.fromEntries(["L", "R"].map((s) => [s, posed(worn(`${gear}_${s}`), pose)]));
	const shells = gear && Object.fromEntries(["L", "R"].map((s) => [s, strapped(body, s, pads[s])]));
	const tubes = Object.fromEntries(
		["L", "R"].map((s) => [
			s,
			[
				[at(`thigh_${s}`), at(`shin_${s}`), 0.15],
				[at(`shin_${s}`), at(`foot_${s}`), 0.13],
			],
		]),
	);
	if (arms) {
		const skin = worn("Arms", gear ? ["gloved"] : [], build);
		const bare = posed(skin, pose);
		const shirt = worn("Shirt", [], build);
		const front = posed(shirt, pose);
		const trunk = picked(shirt, TRUNK, 0.55).index;
		const middle = [
			[at("hips"), at("chest"), 0.26],
			[at("chest"), at("neck"), 0.24],
		];
		const top = at("head").sub(at("neck"));
		const face = [[at("neck"), at("head").addScaledVector(top, 0.16 / top.length()), 0.2]];
		let head;
		for (const s of ["L", "R"]) {
			const o = s === "L" ? "R" : "L";
			const hand = gear
				? { points: posed(worn(`${gear.replace("Pad", "Glove")}_${s}`), pose), step: 2 }
				: {
						points: bare,
						which: picked(skin, new RegExp(`^(hand|thumb|index|middle|ring|pinky).*_${s}$`), 0.6).points,
						step: 1,
					};
			const fore = { points: bare, which: picked(skin, new RegExp(`^(forearm|hand).*_${s}$`), 0.95).points, step: 1 };
			for (const [bone, { points, which, step }] of [
				[`hand_${s}`, hand],
				[`forearm_${s}`, fore],
			]) {
				if (at(bone).distanceTo(at("head")) < 0.45) {
					head ??= posed(worn("Head_A", ["hat"]), pose);
					put(bone, "head", deepest(points, which, step, head, worn("Head_A", ["hat"]).index, face));
				}
				put(bone, "shirt", deepest(points, which, step, front, trunk, middle));
				put(bone, "trousers", deepest(points, which, step, cloth, trousers.index, [middle[0], ...tubes.L, ...tubes.R]));
				if (gear) for (const l of ["L", "R"]) put(bone, `pad_${l}`, inPad(points, which, step, shells[l]));
				put(
					bone,
					`arm_${o}`,
					deepest(points, which, step * 2, bare, picked(skin, new RegExp(`_${o}$`), 0.6).index, [
						[at(`upperarm_${o}`), at(`forearm_${o}`), 0.1],
						[at(`forearm_${o}`), at(`hand_${o}`), 0.08],
					]),
				);
			}
		}
	}
	if (legs) {
		const shoes = worn("Shoes");
		const boots = posed(shoes, pose);
		for (const s of ["L", "R"]) {
			const o = s === "L" ? "R" : "L";
			const low = picked(trousers, new RegExp(`^(shin|foot|calf|knee).*_${s}$`), 0.5).points;
			const boot = picked(shoes, new RegExp(`_${s}$`), 0.9).points;
			const other = picked(trousers, new RegExp(`_${o}$|^hips`), 0.5).index;
			put(`shin_${s}`, `leg_${o}`, deepest(cloth, low, 1, cloth, other, tubes[o]));
			put(`foot_${s}`, `leg_${o}`, deepest(boots, boot, 1, cloth, other, tubes[o]));
			const toes = [[at(`foot_${o}`), at(`toe_${o}`), 0.16]];
			put(
				`foot_${s}`,
				`foot_${o}`,
				deepest(boots, boot, 1, boots, picked(shoes, new RegExp(`_${o}$`), 0.9).index, toes),
			);
			if (!gear) continue;
			put(`shin_${s}`, `leg_${o}`, inPad(pads[s], undefined, 1, shells[o]));
			put(`shin_${s}`, `leg_${o}`, inPad(cloth, low, 1, shells[o]));
			put(`foot_${s}`, `leg_${o}`, inPad(boots, boot, 1, shells[o]));
		}
	}
	return out;
}
