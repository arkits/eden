import * as THREE from "three";
import { clamp, DEG, lerp, smoothstep } from "../core/math.ts";
import type { Actor } from "../render/players.ts";
import { RATE } from "../render/replay.ts";
import { CREASE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { h } from "../ui/dom.ts";
import { lens, type Shot, toRope, type View } from "./camera.ts";
import type { Stage } from "./stage.ts";
import type { BallInfo } from "./tapes.ts";

// ---------------------------------------------------------------- speed ramp

/** Highlights run at `fast` and drop to `slow` around the moment that matters. All but the speeds in recorded seconds. */
export const RAMP = {
	fast: 0.55,
	slow: 0.14,
	/** Slowing down before the moment, at its slowest either side of it, and picking up again after. */
	lead: 0.28,
	hold: 0.04,
	ease: 0.34,
};
/** How fast a highlight runs `t` seconds into the recording, with the moments it slows down for at `marks`. */
export function rampRate(t: number, marks: readonly number[], r = RAMP): number {
	const near = marks.reduce((most, at) => {
		const past = t - at;
		return Math.max(most, 1 - smoothstep(r.hold, r.hold + (past < 0 ? r.lead : r.ease), Math.abs(past)));
	}, 0);
	return lerp(r.fast, r.slow, near);
}

// ---------------------------------------------------------------- timeline

export const SPEEDS = [0.1, 0.25, 0.5, 1] as const;
/** Moments worth jumping to, in the order they can happen. */
const EVENTS = {
	release: "Release",
	bounce: "Bounce",
	contact: "Contact",
	moment: "Key moment",
	bails: "Bails off",
} as const;
export type EventName = keyof typeof EVENTS;

/** Named moments that are still on a recording this long, first to last. */
export function eventTicks(at: (name: EventName) => number | undefined, duration: number) {
	return (Object.keys(EVENTS) as EventName[])
		.map((name) => ({ name, label: EVENTS[name], at: at(name) ?? -1 }))
		.filter((e) => e.at >= 0 && e.at <= duration)
		.sort((a, b) => a.at - b.at);
}

/** Where a recording is being watched, and how fast. Never leaves 0 to `duration`. */
export class Playhead {
	readonly duration: number;
	at = 0;
	speed: number = 0.25;
	playing = false;

	constructor(duration: number) {
		this.duration = Math.max(0, Number.isFinite(duration) ? duration : 0);
	}
	get ended() {
		return this.at >= this.duration - 1e-6;
	}
	seek(t: number) {
		this.at = clamp(Number.isFinite(t) ? t : 0, 0, this.duration);
	}
	/** Stop, and move by whole frames. */
	step(frames: number) {
		this.playing = false;
		this.seek((Math.round(this.at * RATE) + frames) / RATE);
	}
	/** Play or pause. At the end it starts again. */
	toggle() {
		if (!this.playing && this.ended) this.at = 0;
		this.playing = !this.playing && this.duration > 0;
	}
	/** Move on by `dt` real seconds. Returns how much of the recording went by. */
	tick(dt: number) {
		if (!this.playing) return 0;
		const from = this.at;
		this.seek(from + dt * this.speed);
		if (this.ended) this.playing = false;
		return this.at - from;
	}
}

// ---------------------------------------------------------------- cameras

/** Metres across the picture that a free camera may show. */
const WIDTH = [0.5, 110] as const;
const UP = new THREE.Vector3(0, 1, 0);

/** A camera on a string: it circles, moves in and out from, and slides along with the point it looks at. */
export class Orbit {
	/** Heading from the point to the camera, and radians above the ground. */
	yaw = 0;
	pitch = 0.2;
	dist = 8;
	/** Vertical field of view for a 16:9 picture. */
	fov = 34;
	/** From what it follows to what it looks at. */
	readonly offset = new THREE.Vector3();

	/** Carry on from another camera's picture. */
	from({ pos, look, fov }: Pick<View, "pos" | "look" | "fov">, centre: THREE.Vector3) {
		const arm = pos.clone().sub(look);
		this.dist = Math.max(0.01, arm.length());
		this.yaw = Math.atan2(arm.x, arm.z);
		this.pitch = clamp(Math.asin(clamp(arm.y / this.dist, -1, 1)), -0.15, 1.5);
		this.fov = fov;
		this.offset.subVectors(look, centre);
	}
	/** Metres from side to side of the picture, at the point it looks at. */
	get width() {
		return (this.dist * Math.tan((this.fov * DEG) / 2) * 32) / 9;
	}
	turn(yaw: number, pitch: number) {
		this.yaw += yaw;
		this.pitch = clamp(this.pitch + pitch, -0.15, 1.5);
	}
	/** Show this many times as much. */
	zoom(k: number) {
		this.dist *= clamp(this.width * k, ...WIDTH) / this.width;
	}
	/** Slide by a share of the picture's width, right and up. */
	pan(right: number, up: number) {
		const back = this.back();
		const x = new THREE.Vector3().crossVectors(UP, back).normalize();
		const y = new THREE.Vector3().crossVectors(back, x);
		this.offset.addScaledVector(x, right * this.width).addScaledVector(y, up * this.width);
		this.offset.clampLength(0, 60);
	}
	private back() {
		const flat = Math.cos(this.pitch);
		return new THREE.Vector3(Math.sin(this.yaw) * flat, Math.sin(this.pitch), Math.cos(this.yaw) * flat);
	}
	view(centre: THREE.Vector3): View {
		const look = centre.clone().add(this.offset);
		look.y = Math.max(0, look.y);
		const back = this.back();
		// Low down, the stands are in the way. Come inside the rope and widen the lens to match.
		const high = smoothstep(16, 34, look.y + back.y * this.dist) * 200;
		const room = Math.max(3, toRope(look, this.yaw) - 1) / Math.max(0.05, Math.cos(this.pitch)) + high;
		const d = Math.min(this.dist, room);
		const fov = d < this.dist ? Math.min(75, lens(this.width, d)) : this.fov;
		const pos = look.clone().addScaledVector(back, d);
		pos.y = Math.max(0.12, pos.y);
		return { pos, look, fov, stiff: 45 };
	}
}

export const PRESETS = { main: "Main", side: "Side-on", stumps: "Stump cam", high: "High aerial" } as const;
export type Preset = keyof typeof PRESETS;
/** What the fixed cameras need to know about a moment. */
export interface Scene {
	/** Where the main camera stands. */
	main: [number, number, number];
	/** 1 for a right-hander. */
	side: 1 | -1;
	ball: THREE.Vector3;
	/** Seconds since the ball reached the bat. */
	gone: number;
}
/** The picture from one of the broadcast cameras. Those in the stands go with the ball once it has been hit away. */
export function presetView(which: Preset, { main, side, ball, gone }: Scene): View {
	const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
	// In front of middle stump at the bowler's end, looking up the pitch.
	if (which === "stumps") return { pos: v(0, 0.74, -STUMPS_Z + 0.2), look: v(0, 0.95, CREASE_Z), fov: 26, stiff: 1e5 };
	const away = gone > 0 ? smoothstep(6, 20, Math.hypot(ball.x, ball.z - CREASE_Z)) : 0;
	const on = (pos: THREE.Vector3, look: THREE.Vector3, width: number, wide: number): View => {
		look.lerp(ball, away);
		return { pos, look, fov: Math.min(60, lens(lerp(width, wide, away), pos.distanceTo(look))), stiff: 45 };
	};
	if (which === "main") return on(v(...main), v(0, 0.9, 4), 12, 28);
	// From the off side, since the umpire stands on the other, and high enough to see over any fielder.
	if (which === "side") return on(v(63 * side, 9, CREASE_Z), v(0, 1.05, CREASE_Z - 1.2), 8.5, 18);
	return on(v(0, 46, -11), v(0, 0, -1.5), 46, 64);
}

// ---------------------------------------------------------------- the picture, borrowed

/** Hand the stage over to its recording. Call what this returns to put players, ball and camera back as they were. */
export function borrow(stage: Stage): () => void {
	const { camera, world, ball, guides, fx, replayAt } = stage;
	const back = [camera.keep(), world.keepFocus(), stage.bringBack()] as const;
	const { streak, spin } = ball;
	const shown = [guides.group.visible, fx.group.visible] as const;
	ball.streak = guides.group.visible = fx.group.visible = false;
	stage.replayAt = 0;
	return () => {
		stage.replayAt = replayAt;
		Object.assign(ball, { streak, spin });
		ball.clearTrail();
		[guides.group.visible, fx.group.visible] = shown;
		for (const put of back.toReversed()) put();
	};
}

// ---------------------------------------------------------------- the screen

/** What to call a ball. */
export interface Caption {
	/** What it goes under in the list. Either may be empty. */
	team: string;
	over: string;
	/** On its button. */
	label: string;
	/** Which one it was, and what came of it. */
	number: string;
	title: string;
	/** A wicket or a boundary. */
	big: boolean;
}
/** A ball that can be shown. */
export interface Clip extends Caption, Pick<BallInfo, "striker" | "bowler" | "side" | "arm"> {
	/** Get it ready. What this gives puts it on the stage, once the stage has been borrowed. */
	open(): Promise<() => void>;
}

export interface ReplayOptions {
	stage: Stage;
	/** Where the controls go. Everything else in here is out of sight meanwhile. */
	root: HTMLElement;
	/** First to last. */
	clips: readonly Clip[];
	/** The one to begin with, already open. */
	at: number;
	first: () => void;
	/** Go through them all at full speed, one after another. */
	all?: boolean;
	/** Told when one cannot be opened. */
	lost?(e: unknown): void;
	/** Where the main camera stands for a bowler's arm, once the ground is the right way round. */
	main(arm: 1 | -1): [number, number, number];
	/** Which way the player holds the aim keys, to turn the camera. */
	aim?(): { x: number; y: number };
}
type Follow = "ball" | "batter";
const about = (c: Clip) => `${c.number}, ${c.bowler.name} to ${c.striker.name}`;
/** Seconds on the last frame before the next ball follows. */
const REST = 0.5;

/** The next ball to show, or the one before. `only` leaves out all but wickets and boundaries. */
export function neighbour(clips: readonly Pick<Caption, "big">[], at: number, by: 1 | -1, only: boolean) {
	for (let i = at + by; i >= 0 && i < clips.length; i += by) if (!only || clips[i]?.big) return i;
	return undefined;
}

/** Any ball of the match again, at any speed and from anywhere, with the match waiting. */
export class ReplayView {
	/** Settles once everything is back as it was. */
	readonly closed: Promise<void>;
	head = new Playhead(0);
	private readonly o: ReplayOptions;
	private readonly restore: () => void;
	private readonly orbit = new Orbit();
	/** Which ball is on show, and the last one asked for. */
	private now = -1;
	private wanted: number;
	/** Only wickets and boundaries. */
	private only = false;
	/** Go on to the next ball at the end of each. */
	private onwards: boolean;
	private rest = 0;
	private batter?: Actor;
	private contact = Number.POSITIVE_INFINITY;
	private main: [number, number, number] = [0, 0, 0];
	private preset?: Preset = "main";
	private follow?: Follow;
	/** What a free camera circles while it follows nobody. */
	private readonly still = new THREE.Vector3();
	private readonly at = new THREE.Vector3();
	private readonly el: HTMLElement;
	private readonly slider: HTMLInputElement;
	private readonly rail = h("div", { class: "track" });
	private readonly jumps = h("div", { class: "opts", role: "group", "aria-label": "Jump to" });
	private readonly title = h("h2", { "aria-live": "polite" });
	private readonly detail = h("p");
	private readonly chips: HTMLButtonElement[] = [];
	private readonly prev = h("button", { onclick: () => this.skip(-1), title: "Previous ball (B)" }, "Prev");
	private readonly next = h("button", { onclick: () => this.skip(1), title: "Next ball (N)" }, "Next");
	private readonly time = h("output");
	private readonly play = h("button", { class: "play", onclick: () => this.toggle() });
	private readonly choices: { el: HTMLElement; on: () => boolean }[] = [];
	private readonly fingers = new Map<number, { x: number; y: number }>();
	private moved = 0;
	private finish = () => {};

	constructor(o: ReplayOptions) {
		this.o = o;
		this.wanted = o.at;
		this.onwards = !!o.all;
		this.head.speed = o.all ? 1 : 0.25;
		this.restore = borrow(o.stage);

		const choice = (label: string, on: () => boolean, pick: () => void, title?: string) => {
			const el = h("button", { onclick: pick, title }, label);
			this.choices.push({ el, on });
			return el;
		};
		const group = (label: string, ...of: HTMLElement[]) =>
			h("div", { class: "opts", role: "group", "aria-label": label }, ...of);
		this.slider = h("input", {
			type: "range",
			min: 0,
			step: 1 / RATE,
			"aria-label": "Position in the replay",
			oninput: () => {
				this.head.playing = false;
				this.head.seek(Number(this.slider.value));
			},
		});
		const several = o.clips.length > 1;
		const some = o.clips.some((c) => c.big);
		this.el = h(
			"div",
			{ class: "panel film", role: "dialog", "aria-modal": "true", "aria-label": "Replays" },
			// First, so that it answers the back button while everything else is hidden.
			h("div", { class: "unhide" }),
			h("div", { class: "slate" }, this.title, this.detail),
			h(
				"div",
				{ class: "desk" },
				several &&
					h(
						"div",
						{ class: "line" },
						group("Ball", this.prev, this.next),
						this.list(),
						group(
							"Go through",
							choice(
								"Play on",
								() => this.onwards,
								() => {
									this.onwards = !this.onwards;
								},
								"Go on to the next ball at the end of each",
							),
							...(some
								? [
										choice(
											"Highlights",
											() => this.only,
											() => this.sift(!this.only),
											"Fours, sixes and wickets only",
										),
									]
								: []),
						),
					),
				h("div", { class: "line" }, this.rail, this.time),
				h(
					"div",
					{ class: "row" },
					group(
						"Playback",
						h("button", { onclick: () => this.head.step(-1), title: "Back one frame (,)" }, "-1f"),
						this.play,
						h("button", { onclick: () => this.head.step(1), title: "On one frame (.)" }, "+1f"),
					),
					group(
						"Speed",
						...SPEEDS.map((x) =>
							choice(
								`${x}x`,
								() => this.head.speed === x,
								() => {
									this.head.speed = x;
								},
							),
						),
					),
					this.jumps,
				),
				h(
					"div",
					{ class: "row" },
					group(
						"Camera",
						...(Object.keys(PRESETS) as Preset[]).map((p) =>
							choice(
								PRESETS[p],
								() => this.preset === p,
								() => this.cut(p),
							),
						),
					),
					group(
						"Follow",
						...(["ball", "batter"] as const).map((f) =>
							choice(
								`Follow ${f}`,
								() => this.follow === f,
								() => this.track(f),
							),
						),
					),
					group(
						"Screen",
						h("button", { onclick: () => this.bare(true), title: "Clear the screen for a picture (H)" }, "Hide UI"),
						h("button", { class: "leave", "data-back": "", onclick: () => this.close() }, "Done"),
					),
				),
			),
		);
		this.el.addEventListener("pointerdown", this.press);
		this.el.addEventListener("pointermove", this.drag);
		this.el.addEventListener("pointerup", this.lift);
		this.el.addEventListener("pointercancel", this.lift);
		this.el.addEventListener("wheel", this.wheel, { passive: false });
		this.el.addEventListener("contextmenu", (e) => e.preventDefault());
		// A mouse click leaves the space bar to play and pause.
		this.el.addEventListener("click", (e) => {
			if (e.detail) (document.activeElement as HTMLElement | null)?.blur();
		});
		addEventListener("keydown", this.key);
		o.root.classList.add("filming");
		o.root.append(this.el);
		this.closed = new Promise((resolve) => {
			this.finish = resolve;
		});
		o.first();
		this.show(o.at);
	}

	/** Advance by `dt` real seconds and pose everyone. Returns how much of the recording went by. */
	tick(dt: number) {
		const { playing } = this.head;
		const by = this.head.tick(dt);
		if (playing && this.head.ended) this.rest = REST;
		else if (this.rest > 0) {
			this.rest = this.head.ended && this.wanted === this.now ? this.rest - dt : 0;
			if (this.rest <= 0 && this.head.ended && this.onwards) this.skip(1);
		}
		const { stage, aim } = this.o;
		stage.replayAt = this.head.at;
		stage.recorder.pose(this.head.at);
		const { x, y } = aim?.() ?? { x: 0, y: 0 };
		if (x || y) this.free().turn(-x * dt * 1.6, y * dt * 1.1);
		const at = this.follow === "batter" && this.batter ? this.batter.group.position : stage.ball.position;
		stage.world.setFocus(clamp(at.x, -70, 70), clamp(at.z, -72, 72), 14);
		this.draw();
		return by;
	}
	close() {
		if (!this.el.isConnected) return;
		removeEventListener("keydown", this.key);
		this.el.remove();
		this.o.root.classList.remove("filming");
		this.restore();
		this.finish();
	}

	private draw() {
		const { head } = this;
		this.slider.value = String(head.at);
		const play = head.playing ? "Pause" : "Play";
		if (this.play.textContent !== play) this.play.textContent = play;
		const time = `${head.at.toFixed(2)} / ${head.duration.toFixed(2)} s`;
		if (this.time.textContent !== time) this.time.textContent = time;
		for (const { el, on } of this.choices) {
			const pressed = String(on());
			if (el.getAttribute("aria-pressed") !== pressed) el.setAttribute("aria-pressed", pressed);
		}
	}

	// ---- balls

	/** Every ball under its over, and every over under its innings. */
	private list() {
		const list = h("div", { class: "overs opts" });
		let [team, over] = ["", ""];
		let row: HTMLElement | undefined;
		this.o.clips.forEach((c, i) => {
			if (!row || c.team !== team || c.over !== over) {
				// The side batting is only named where it changes.
				const name = [c.team !== team && c.team, c.over].filter(Boolean).join(", ");
				row = h("div", { role: "group", "aria-label": `${c.team} ${c.over}`.trim() || "Balls" }, h("span", null, name));
				[team, over] = [c.team, c.over];
				list.append(row);
			}
			const chip = h(
				"button",
				{
					class: c.big && "big",
					"aria-label": `${c.title}. ${about(c)}`,
					onclick: () => this.go(i),
				},
				c.label,
			);
			this.chips.push(chip);
			row.append(chip);
		});
		list.addEventListener(
			"wheel",
			(e) => {
				e.stopPropagation();
				list.scrollLeft += e.deltaY + e.deltaX;
			},
			{ passive: true },
		);
		return list;
	}
	/** Leave out all but wickets and boundaries, or bring the rest back. */
	private sift(only: boolean) {
		this.only = only;
		this.o.clips.forEach((c, i) => {
			(this.chips[i] as HTMLElement).hidden = only && !c.big;
		});
		for (const row of this.el.querySelectorAll<HTMLElement>(".overs > div"))
			row.hidden = !row.querySelector("button:not([hidden])");
		// The first of them, if there is none after this one.
		if (only && !this.o.clips[this.now]?.big)
			this.go(neighbour(this.o.clips, this.now, 1, true) ?? neighbour(this.o.clips, -1, 1, true) ?? this.now);
		this.point();
	}
	private skip(by: 1 | -1) {
		const to = neighbour(this.o.clips, this.wanted, by, this.only);
		if (to !== undefined) this.go(to);
	}
	/** Show another ball, as soon as it is unpacked. Whatever is on stays until then. */
	private async go(to: number) {
		const clip = this.o.clips[to];
		if (!clip) return;
		this.wanted = to;
		this.point();
		try {
			const show = await clip.open();
			// Another may have been asked for since, or the player may have left.
			if (this.wanted !== to || !this.el.isConnected) return;
			show();
			this.show(to);
		} catch (e) {
			this.o.lost?.(e);
			(this.chips[to] as HTMLButtonElement).disabled = true;
			if (this.wanted === to) this.wanted = this.now;
			this.point();
		}
	}
	/** Mark the ball that is on, or about to be, and bring it into view. */
	private point() {
		const { clips } = this.o;
		this.chips.forEach((chip, i) => {
			chip.setAttribute("aria-pressed", String(i === this.wanted));
		});
		this.prev.disabled = neighbour(clips, this.wanted, -1, this.only) === undefined;
		this.next.disabled = neighbour(clips, this.wanted, 1, this.only) === undefined;
		const chip = this.chips[this.wanted];
		const list = chip?.closest<HTMLElement>(".overs");
		if (!chip || !list) return;
		const [a, b] = [chip.getBoundingClientRect(), list.getBoundingClientRect()];
		list.scrollLeft += a.left + a.width / 2 - b.left - b.width / 2;
	}
	/** Set everything here to the ball now on the stage, from just before it was bowled. */
	private show(at: number) {
		const { stage, clips, main } = this.o;
		const { recorder } = stage;
		const clip = clips[at] as Clip;
		this.now = at;
		this.rest = 0;
		this.title.textContent = clip.title;
		this.detail.textContent = about(clip);
		this.main = main(clip.arm);
		this.batter = stage.allActors.find((a) => a.costume === "batter" && a.player?.id === clip.striker.id);
		const { speed } = this.head;
		const head = new Playhead(recorder.duration);
		this.head = head;
		head.speed = speed;
		const ticks = eventTicks((name) => recorder.at(name), head.duration);
		this.contact = recorder.at("contact") ?? Number.POSITIVE_INFINITY;
		// At full speed there has to be longer to look up.
		head.seek((ticks[0]?.at ?? 0) - 0.5 - speed);
		head.playing = true;
		this.slider.max = String(head.duration);
		const place = (t: number) => ({ "--at": String(t / (head.duration || 1)) });
		this.rail.replaceChildren(this.slider, ...ticks.map((e) => h("i", { style: place(e.at) })));
		this.jumps.replaceChildren(
			...ticks.map((e) =>
				h(
					"button",
					{
						onclick: () => {
							head.playing = false;
							head.seek(e.at);
						},
					},
					e.label,
				),
			),
		);
		stage.replayAt = head.at;
		recorder.pose(head.at);
		stage.ball.clearTrail();
		stage.camera.cut(this.shot);
		this.point();
		this.draw();
	}
	private toggle() {
		this.rest = 0;
		this.head.toggle();
	}

	// ---- cameras

	private presetNow(which: Preset) {
		const { stage, clips } = this.o;
		const side = clips[this.now]?.side ?? 1;
		const gone = this.head.at - this.contact;
		return presetView(which, { main: this.main, side, ball: stage.ball.position, gone });
	}
	private centre() {
		if (!this.follow) return this.still;
		if (this.follow === "ball") return this.at.copy(this.o.stage.ball.position);
		return this.batter ? this.at.copy(this.batter.group.position).setY(1.05) : this.still;
	}
	private readonly shot: Shot = () => (this.preset ? this.presetNow(this.preset) : this.orbit.view(this.centre()));
	private cut(to: Preset) {
		this.preset = to;
		this.follow = undefined;
		this.o.stage.camera.cut(this.shot);
	}
	private track(who: Follow) {
		this.free();
		this.follow = who;
		this.orbit.offset.set(0, 0, 0);
		// Near enough to see them, from wherever the camera was.
		this.orbit.fov = 30;
		this.orbit.dist = who === "ball" ? 6 : 5;
		this.orbit.pitch = clamp(this.orbit.pitch, 0.06, 0.5);
		this.o.stage.camera.cut(this.shot);
	}
	/** Take the camera off its tripod. */
	private free() {
		if (this.preset) {
			const now = this.presetNow(this.preset);
			this.still.copy(now.look);
			this.orbit.from(now, this.still);
			this.preset = undefined;
		}
		return this.orbit;
	}

	// ---- hands

	/** Take the controls off the screen, or bring them back. */
	private bare(on: boolean) {
		this.el.classList.toggle("bare", on);
		const show = h("button", { "data-back": "", "aria-label": "Show the controls", onclick: () => this.bare(false) });
		const tip = h("p", { "aria-hidden": "true" }, "Tap, or press H, to bring the controls back");
		this.el.firstElementChild?.replaceChildren(...(on ? [show, tip] : []));
	}
	private readonly key = (e: KeyboardEvent) => {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const { head } = this;
		const preset = (Object.keys(PRESETS) as Preset[])[Number(/^Digit([1-4])$/.exec(e.code)?.[1] ?? 0) - 1];
		if (e.code === "Space" && !(e.target instanceof HTMLButtonElement)) this.toggle();
		else if (e.code === "Comma") head.step(-1);
		else if (e.code === "Period") head.step(1);
		else if (e.code === "KeyB") this.skip(-1);
		else if (e.code === "KeyN") this.skip(1);
		else if (e.code === "KeyH" && !e.repeat) this.bare(!this.el.classList.contains("bare"));
		else if (preset) this.cut(preset);
		else return;
		e.preventDefault();
	};
	private readonly press = (e: PointerEvent) => {
		if ((e.target as HTMLElement).closest(".desk")) return;
		this.el.setPointerCapture(e.pointerId);
		if (!this.fingers.size) this.moved = 0;
		this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
	};
	private readonly drag = (e: PointerEvent) => {
		const p = this.fingers.get(e.pointerId);
		if (!p) return;
		const [dx, dy] = [e.clientX - p.x, e.clientY - p.y];
		this.moved += Math.hypot(dx, dy);
		// A tap is never perfectly still.
		if (this.moved < 5) return;
		const orbit = this.free();
		const width = this.el.clientWidth || 1;
		const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
		if (other) {
			const before = Math.hypot(p.x - other.x, p.y - other.y);
			const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
			if (before > 10 && after > 10) orbit.zoom(before / after);
			// Each finger is half of the hand.
			orbit.pan(-dx / width / 2, dy / width / 2);
		} else if (e.shiftKey || e.buttons & 6) orbit.pan(-dx / width, dy / width);
		else orbit.turn((-dx / width) * 5, (dy / width) * 4);
		Object.assign(p, { x: e.clientX, y: e.clientY });
	};
	private readonly lift = (e: PointerEvent) => {
		if (!this.fingers.delete(e.pointerId)) return;
		if (e.type === "pointerup" && this.moved < 5 && this.el.classList.contains("bare")) this.bare(false);
	};
	private readonly wheel = (e: WheelEvent) => {
		e.preventDefault();
		this.free().zoom(Math.exp(clamp(e.deltaY * (e.deltaMode ? 24 : 1), -240, 240) * 0.0014));
	};
}
