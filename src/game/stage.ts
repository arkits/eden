import * as THREE from "three";
import { clamp, damp, wrapAngle } from "../core/math.ts";
import { type Player, type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import type { TimeOfDay, VenueId } from "../data/venues.ts";
import { Arena } from "../physics/arena.ts";
import { rehearse } from "../physics/flight.ts";
import { loadPhysics } from "../physics/rapier.ts";
import type { Loader } from "../render/assets.ts";
import { BallView } from "../render/ballview.ts";
import { Field } from "../render/field.ts";
import { FieldEffects } from "../render/fx.ts";
import { Guides } from "../render/guides.ts";
import { parkedCars } from "../render/gullyCars.ts";
import { GullyGlass } from "../render/gullyGlass.ts";
import { type Actor, OFFICIALS, PlayerKit } from "../render/players.ts";
import { PracticeGround } from "../render/practice.ts";
import type { Quality } from "../render/quality.ts";
import { Recorder } from "../render/replay.ts";
import { Stadium } from "../render/stadium.ts";
import { TemporalScenePass } from "../render/temporal.ts";
import { loadTurf } from "../render/textures.ts";
import { Wicket } from "../render/wicket.ts";
import { World } from "../render/world.ts";
import { CREASE_Z } from "../sim/ballistics.ts";
import { CameraRig } from "./camera.ts";

export const STANCE_Z = CREASE_Z + 0.22;
/** How many players new to the ground may have a piece of them got ready in one frame. */
const PIECES = 2;

function flagTexture(): THREE.Texture {
	const c = document.createElement("canvas");
	c.width = 256;
	c.height = 128;
	const g = c.getContext("2d") as CanvasRenderingContext2D;
	g.fillStyle = "#0a3d24";
	g.fillRect(0, 0, 256, 128);
	g.fillStyle = "#ffb42e";
	g.fillRect(0, 96, 256, 14);
	g.fillStyle = "#f4f1e6";
	g.font = 'italic 800 84px "Barlow Condensed", sans-serif';
	g.textAlign = "center";
	g.fillText("EDEN", 128, 78);
	const t = new THREE.CanvasTexture(c);
	t.colorSpace = THREE.SRGBColorSpace;
	t.flipY = false;
	return t;
}

/** The ground and everyone on it. */
export class Stage {
	readonly world: World;
	readonly stadium: Stadium;
	readonly field: Field;
	readonly fx: FieldEffects;
	readonly venue: VenueId;
	readonly kit: PlayerKit;
	readonly wickets: { striker: Wicket; bowler: Wicket };
	readonly ball: BallView;
	readonly guides = new Guides();
	readonly glass?: GullyGlass;
	/** Physics for whatever is loose: ball, stumps, bails. */
	readonly arena: Arena;
	readonly camera: CameraRig;
	readonly umpires: { main: Actor; leg: Actor };
	recorder: Recorder;
	/** While set, actors are posed by the recorder rather than their clips. */
	replayAt?: number;
	/** Whoever is carrying the ball between plays. */
	ballHolder?: Actor;
	/** 0-1 ambient mood of the crowd. */
	mood = 0.25;
	private active?: Set<string>;
	private fielders = new Map<string, Actor>();
	private readonly batters = new Map<string, Actor>();
	private readonly frustum = new THREE.Frustum();
	private readonly m4 = new THREE.Matrix4();
	private time = 0;
	private castKey = "";
	/** Everyone in the recording. Whoever has gone off since is kept until the next one starts. */
	private filmed: Actor[] = [];
	private gone: Actor[] = [];
	private filmedFar = false;
	private reviewing = false;
	private readonly loader: Loader;
	private practice?: PracticeGround;

	private constructor(p: Pick<Stage, "world" | "stadium" | "field" | "kit" | "wickets" | "venue">, loader: Loader) {
		this.loader = loader;
		this.world = p.world;
		this.stadium = p.stadium;
		this.field = p.field;
		this.venue = p.venue;
		this.arena = new Arena(p.venue === "gully");
		this.fx = new FieldEffects(p.world.night);
		this.kit = p.kit;
		this.wickets = p.wickets;
		this.ball = new BallView(p.kit.ball);
		this.ball.addTo(this.world);
		this.camera = new CameraRig(this.world);
		this.camera.street = this.venue === "gully";
		const { scene } = this.world;
		scene.add(
			this.stadium.group,
			this.field.group,
			this.fx.group,
			this.wickets.striker.group,
			this.wickets.bowler.group,
			this.guides.group,
		);
		if (this.venue === "gully") {
			this.glass = new GullyGlass();
			this.stadium.group.add(this.glass.frames, parkedCars());
			scene.add(this.glass.damage);
		}
		TemporalScenePass.backdrop(this.stadium.group);
		TemporalScenePass.backdrop(this.field.group);
		if (this.stadium.pyro) scene.add(this.stadium.pyro.object);
		for (const m of this.stadium.solids()) this.arena.addStand(m);
		const { crowd, info } = this.stadium;
		crowd.bake(this.world.renderer);
		if (!this.world.night) {
			const sun = new THREE.Vector3(...info.sun).normalize();
			crowd.shade((x, y, z) => this.arena.lit(x, y, z, sun));
		}
		this.world.reflect(this.stadium);
		this.wickets.striker.join(this.arena);
		this.wickets.bowler.join(this.arena);
		const ump = (x: number, z: number, h: number, face: string, from = 0) => {
			const a = this.kit.create("umpire", "ump", undefined, face);
			a.place(x, z, h);
			a.play("ump_idle", { fade: 0, from });
			scene.add(a.group);
			return a;
		};
		this.umpires = {
			main: ump(-0.35, -12.9, 0, OFFICIALS.main),
			leg: ump(p.venue === "gully" ? -6.45 : -21, 9, Math.PI / 2, OFFICIALS.leg, 5),
		};
		this.recorder = new Recorder([], []);
	}

	static async load(
		host: HTMLElement,
		renderer: THREE.WebGLRenderer,
		venue: VenueId,
		quality: Quality,
		loader: Loader,
		sides: Sides,
		time: TimeOfDay,
	) {
		const world = new World(host, renderer, venue, quality, time);
		const [stadium, kit, wickets, turf] = await Promise.all([
			Stadium.load(loader, venue, quality, flagTexture(), sides, time),
			PlayerKit.load(loader, sides),
			Wicket.pair(loader, venue === "gully"),
			loadTurf(loader),
			loadPhysics().then(rehearse),
		]);
		const field = new Field(venue, quality, turf, stadium.boards, world.night, stadium.streetBrick);
		world.light(stadium, field.group);
		return new Stage({ world, stadium, field, kit, wickets, venue }, loader);
	}

	/** The training lanes share the venue's daylight or floodlights, equipment and player kits. */
	setNets(on: boolean) {
		if (on && !this.practice) {
			this.practice = new PracticeGround(this.field.textures, this.world.night, this.ball.position);
			TemporalScenePass.backdrop(this.practice.group);
			this.world.scene.add(this.practice.group);
		}
		if (this.practice) this.practice.group.visible = on;
		this.stadium.group.visible = this.field.group.visible = !on;
		this.umpires.main.hidden = this.umpires.leg.hidden = on;
		this.arena.setNets(on);
		this.camera.street = this.venue === "gully" && !on;
	}

	get inNets() {
		return this.practice?.group.visible ?? false;
	}

	/** Bring out the fielding side. */
	setFielding(team: TeamId) {
		for (const a of this.fielders.values()) a.dispose();
		for (const a of this.batters.values()) a.dispose();
		this.fielders.clear();
		this.active = undefined;
		this.batters.clear();
		this.dropFilmed();
		// The same names may be back, but not the same bodies.
		this.castKey = "";
		TEAMS[team].players.forEach((p, i) => {
			const a = this.kit.create(p.role === "wk" ? "keeper" : "fielder", team, p);
			a.play("ready", { fade: 0, from: (i * 0.37) % 2 });
			this.world.scene.add(a.group);
			this.fielders.set(p.id, a);
		});
	}
	fielder(id: string): Actor {
		const a = this.fielders.get(id);
		if (!a) throw new Error(`${id} is not on the field`);
		return a;
	}
	/** The other squad members stay off camera and out of the replay until their turn to bowl. */
	selectField(ids: string[]) {
		this.active = new Set(ids);
		for (const [id, a] of this.fielders) if (!this.active.has(id)) a.group.visible = false;
	}
	get fieldingSide() {
		return this.active ? Array.from(this.active, (id) => this.fielder(id)) : [...this.fielders.values()];
	}

	/** Batters at the crease. Anyone else is taken off. */
	setBatters(team: TeamId, pair: Player[]) {
		for (const [id, a] of this.batters) {
			if (pair.some((p) => p.id === id)) continue;
			// The player may yet want to see how they got out.
			if (this.filmed.includes(a)) {
				a.group.visible = false;
				this.gone.push(a);
			} else a.dispose();
			this.batters.delete(id);
		}
		for (const p of pair) {
			if (this.batters.has(p.id)) continue;
			const a = this.kit.create("batter", team, p);
			a.giveBat();
			a.play("bat_idle", { fade: 0 });
			this.world.scene.add(a.group);
			this.batters.set(p.id, a);
		}
	}
	/** Some of the side that batted last, without pads or bat, to shake hands. */
	bringOut(team: TeamId, players: Player[]) {
		return players.map((p) => {
			const a = this.kit.create("fielder", team, p);
			this.world.scene.add(a.group);
			this.batters.set(p.id, a);
			return a;
		});
	}
	batter(id: string): Actor {
		const a = this.batters.get(id);
		if (!a) throw new Error(`${id} is not batting`);
		return a;
	}
	/** Everyone in the picture. */
	get allActors(): Actor[] {
		if (this.reviewing) return this.filmed;
		return [...this.fieldingSide, ...this.batters.values(), this.umpires.main, this.umpires.leg];
	}

	/** Let go of the ball where it is, moving at `v`, and let it bounce off whatever it meets. */
	freeBall(v: { x: number; y: number; z: number }) {
		this.ballHolder = undefined;
		this.ball.rolling = true;
		this.arena.free(this.ball.position, v);
	}
	holdBall() {
		this.arena.hold();
		this.ball.rolling = false;
	}

	/** Start recording, rebuilding the buffer if the cast has changed. */
	record() {
		const actors = this.allActors;
		const key = [...(this.active ?? this.fielders.keys()), ...this.batters.keys()].join();
		if (key !== this.castKey) {
			this.castKey = key;
			this.dropFilmed();
			this.filmed = actors;
			this.recorder = new Recorder(actors, [
				this.ball.object,
				...this.wickets.striker.parts,
				...this.wickets.bowler.parts,
			]);
		}
		this.filmedFar = this.farEnd;
		this.glass?.reset();
		this.recorder.start();
	}
	private dropFilmed() {
		for (const a of this.gone) a.dispose();
		this.gone = [];
		this.filmed = [];
	}
	/** There is a recording, and everyone in it is still to hand. */
	get replayable() {
		return this.filmed.length > 0 && this.recorder.duration > 0;
	}
	/** Swap whoever is out there now for those in the recording, at the end it was made. Call what this returns to swap back. */
	bringBack(): () => void {
		const { farEnd } = this;
		const swap = (on: boolean) => {
			const before = this.allActors;
			this.reviewing = on;
			// Drawing the next frame brings back whoever belongs in it.
			for (const a of [...before, ...this.allActors]) a.group.visible = false;
			this.setEnd(on ? this.filmedFar : farEnd);
		};
		swap(true);
		return () => swap(false);
	}

	/** Advance animation. `gdt` is game time, `dt` real time. */
	update(gdt: number, dt: number) {
		this.time += dt;
		if (this.replayAt !== undefined) {
			this.recorder.pose(this.replayAt);
			this.glass?.draw(this.replayAt - (this.recorder.at("glass") ?? Infinity));
		} else {
			const ball = this.ball.object.visible ? this.ball.position : undefined;
			for (const a of this.allActors) {
				a.watch = a === this.ballHolder ? undefined : ball;
				a.ambientMood = this.mood;
				a.update(gdt);
			}
			if (this.arena.loose) {
				const at = this.ball.position;
				const near = this.allActors.filter((a) => !a.hidden && a.group.position.distanceToSquared(at) < 6);
				this.arena.bodies(near.slice(0, 4).flatMap((a) => a.limbs()));
			}
			this.arena.update(gdt, this.ball.position);
			if (this.ballHolder) {
				this.holdBall();
				this.ballHolder.handPosition(this.ball.position);
				this.ball.clearTrail();
			}
			this.recorder.capture(gdt);
			this.glass?.draw(this.inNets ? -1 : undefined);
		}
		this.wickets.striker.update(this.time);
		this.wickets.bowler.update(this.time);
		this.guides.update(dt);
		this.fx.update(gdt);
		if (!this.inNets) this.stadium.update(dt, this.mood);
	}

	render(gdt: number, dt: number) {
		this.camera.tripod = this.replayAt !== undefined;
		this.camera.update(dt);
		const cam = this.world.camera;
		this.ball.update(gdt, cam, dt);
		if (!this.inNets) {
			this.field.update(this.time, cam, this.world.renderer);
			this.stadium.frame(cam, this.world.renderer.domElement.height, this.farEnd);
		}
		this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
		const smears = this.world.quality.name !== "low";
		for (const a of this.allActors) {
			a.cull(cam, this.frustum, this.world.quality);
			if (smears) a.expose(dt);
		}
		const done: (() => void)[] = [];
		for (const a of this.allActors) {
			const undo = done.length < PIECES && a.prepare();
			if (undo) done.push(undo);
		}
		this.world.render(dt);
		for (const undo of done) undo();
	}

	/**
	 * Change ends. The pitch stays put and the bowler always runs towards +Z, so it is the rest of
	 * the ground that turns round: stands, sky, sun and floodlights.
	 */
	setEnd(far: boolean) {
		if (this.farEnd === far) return;
		this.farEnd = far;
		this.stadium.group.rotation.y = far ? Math.PI : 0;
		this.stadium.crowd.turn(far);
		this.arena.turn(far);
		this.world.turn(far);
	}
	/** True while bowling from the far end. */
	farEnd = false;

	/** Player preferences: no strobing or shaking picture, and a frame rate to hold. */
	comfort(flashes: boolean, fps: number) {
		this.stadium.strobe = flashes;
		if (this.glass) this.glass.flashes = flashes;
		this.camera.steady = !flashes;
		this.world.targetFps = fps ? Math.min(60, fps) : 60;
	}

	/** Compile shaders and upload textures before the first real frame, for those still to come out as well. */
	async warmUp(batting: TeamId) {
		const { renderer, scene } = this.world;
		// Shaders go when the last thing drawn with them does, so this one waits out of sight for the whole match.
		const spare = this.kit.create("batter", batting, TEAMS[batting].players[0]);
		spare.giveBat();
		spare.group.visible = false;
		scene.add(spare.group);
		this.spare = spare;
		await this.loader.upload(renderer);
		await this.world.warmUp();
		for (const a of this.allActors) a.prepared();
		this.render(0, 0.001);
	}
	private spare?: Actor;

	dispose() {
		this.active = undefined;
		for (const a of this.allActors) a.dispose();
		this.spare?.dispose();
		this.dropFilmed();
		this.practice?.dispose();
		this.fx.dispose();
		this.arena.dispose();
		this.world.dispose();
		this.kit.dispose();
		this.field.dispose();
		this.stadium.crowd.dispose();
		this.loader.dispose();
	}
}

/** Ease an actor towards a simulated position without teleporting. */
export class Follower {
	readonly actor: Actor;
	private ox = 0;
	private oz = 0;
	constructor(actor: Actor) {
		this.actor = actor;
	}
	/** Remember how far the drawn actor is from where the simulation has it. */
	resync(x: number, z: number) {
		this.ox = this.actor.group.position.x - x;
		this.oz = this.actor.group.position.z - z;
	}
	/** `bias` is how far off the simulated Z to settle. */
	follow(x: number, z: number, heading: number, dt: number, rate = 5, turn = 11, bias = 0) {
		this.ox = damp(this.ox, 0, rate, dt);
		this.oz = damp(this.oz, bias, rate, dt);
		this.actor.group.position.set(x + this.ox, 0, z + this.oz);
		const by = wrapAngle(heading - this.actor.heading);
		this.actor.pivot(by);
		const pace = this.actor.clip.startsWith("turn_") ? Math.min(turn, 4.2) : turn;
		this.actor.heading += clamp(by, -pace * dt, pace * dt);
	}
}
