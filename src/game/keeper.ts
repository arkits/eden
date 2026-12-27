import * as THREE from "three";
import { clamp, smoothstep, type Vec3 } from "../core/math.ts";
import { type Actor, rootAt } from "../render/players.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";

/** Seconds before the ball reaches the keeper at which they can start to dive for it. */
export const DIVE_LEAD = 0.5;

/** Step of `path` at which the ball gets to `z`, or the last one. */
const reaches = (path: Vec3[], z: number) => {
	const k = path.findIndex((p) => p.z >= z);
	return k > 0 ? k : path.length - 1;
};
/** Ball time at which it gets to the keeper, near enough. */
export const passes = (keeper: Actor, path: Vec3[]) => reaches(path, keeper.position.z - 0.5) / 480;

/** The keeper gathering a ball that goes past the bat. `path` is where it goes, 480 steps to a second. */
export class KeeperTake {
	/** Ball time at which it is in the gloves. */
	readonly arrive: number;
	/** Too wide to reach standing up. */
	readonly dive: boolean;
	private readonly keeper: Actor;
	private readonly began: number;
	private readonly grab: number;
	private readonly from: number;
	/** What the clip leaves for the feet to make up. */
	private readonly shuffle: THREE.Vector3;
	private slid = 0;

	constructor(keeper: Actor, path: Vec3[], t: number) {
		this.keeper = keeper;
		this.began = t;
		const { y } = path[reaches(path, keeper.position.z - 0.5)] as Vec3;
		const plan = (clip: string) => {
			const { point: reach, time: grab } = keeper.grabPose(clip, y);
			const at = reaches(path, keeper.position.z - reach.z * keeper.width);
			const arrive = at / 480;
			const lead = Math.max(0.02, arrive - t);
			const from = Math.max(0, grab - lead);
			// A dive carries itself across, as does a step to the side. The other takes stay where they are.
			const dive = clip.startsWith("keep_take_");
			const moves = dive || clip.startsWith("keep_leg_");
			const info = keeper.infoOf(clip);
			const carry = (time: number) => (moves ? rootAt(info, time).sub(rootAt(info, from)) : new THREE.Vector3());
			reach.add(carry(grab));
			const point = new THREE.Vector3().copy(path[at] as Vec3);
			const shuffle = point.clone().sub(keeper.toWorld(reach.toArray())).setY(0);
			return { clip, grab, arrive, lead, from, dive, moves, point, shuffle, carry };
		};
		let take = plan(y < 0.24 ? "pickup_still" : y < 0.57 ? "catch_low" : y > 1.25 ? "catch_high" : "keep_take");
		const across = take.shuffle.x;
		// Facing down the pitch, the keeper's left is towards -x. The clips are mirrored again for a left-hander.
		const hand = across < 0 !== keeper.lefty ? "L" : "R";
		const nearer = (clip: string) => {
			const other = plan(clip);
			if (other.shuffle.length() < take.shuffle.length()) take = other;
		};
		// Up at the stumps they stay on their feet: a step across, and the gloves come back to the bails.
		const up = keeper.position.z < STUMPS_Z + 3;
		if (up && y > 0.3 && y < 1.15 && Math.abs(across) > 0.32) nearer(`keep_leg_${hand}`);
		if (y < 1.22 && Math.abs(across) > 0.9) nearer(`keep_take_${hand}`);
		const { clip, grab, from, lead, dive, moves, point } = take;
		this.grab = grab;
		this.from = from;
		this.arrive = take.arrive;
		this.dive = dive;
		this.shuffle = take.shuffle.clampLength(0, 1.6);
		// Close to the bat the gloves can take the ball before the trailing boot comes down.
		const until = Math.max(grab, from + 0.2);
		const to = keeper.toWorld(take.carry(until).toArray()).add(this.shuffle);
		keeper.play(clip, {
			from,
			fade: Math.min(0.15, lead / 2),
			travel: moves,
			receive: { point, grab },
			steps: dive ? undefined : { to, heading: keeper.heading, until },
		});
		if (!dive) return;
		const velocity = keeper.toWorld(take.carry(grab).toArray(), keeper.heading, { x: 0, z: 0 });
		keeper.reactToDive({
			velocity: velocity.add(this.shuffle).setY(0).divideScalar(lead),
			heading: keeper.heading,
			diveSide: across < 0 ? 1 : -1,
			catchHeight: y,
			isKeeper: true,
			delay: lead + 0.06,
		});
	}

	/** Move to ball time `t`, in step with the ball. */
	step(t: number) {
		const u = t >= this.arrive ? 1 : clamp((t - this.began) / (this.arrive - this.began), 0, 1);
		const k = smoothstep(0, 1, u);
		this.keeper.group.position.addScaledVector(this.shuffle, k - this.slid);
		this.slid = k;
		this.keeper.sync(
			this.dive ? clamp(this.grab + t - this.arrive, 0, this.grab) : this.from + (this.grab - this.from) * u,
		);
	}
}
