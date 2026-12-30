import * as THREE from "three";
import { type Player, type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import type { TimeOfDay, VenueId } from "../data/venues.ts";
import { Arena } from "../physics/arena.ts";
import { rehearse } from "../physics/flight.ts";
import { loadPhysics } from "../physics/rapier.ts";
import type { Loader } from "../render/assets.ts";
import { BallView } from "../render/ballview.ts";
import { makeRoom } from "../render/berth.ts";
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
import { type BallInfo, type Role, type Struck, type Tape, Tapes } from "./tapes.ts";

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

/** A recording, and what it takes to show it. */
interface Film {
	recorder: Recorder;
	/** Everyone in it. */
	cast: Actor[];
	/** Bowled from the far end. */
	far: boolean;
	glass: Struck;
}

type Look = Pick<Role, "hidden" | "worn">;
function dress(a: Actor, look?: Look) {
	if (!look) return;
	a.hidden = look.hidden;
	a.worn = look.worn;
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
	/** Set by photo mode, which has the ground to itself: nobody else is there, and it poses them. See `setCast`. */
	private cast?: readonly Actor[];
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
	/** Which ball that is. */
	private info?: BallInfo;
	/** The balls before it. */
	readonly tapes: Tapes;
	/** Whether a ball is one to keep for longest, when there is no room for all. */
	matters: (ball: BallInfo) => boolean = () => false;
	private reviewing = false;
	/** Brought back for an old recording, and only for that. */
	private extras: Actor[] = [];
	private readonly loader: Loader;
	private practice?: PracticeGround;

	private constructor(p: Pick<Stage, "world" | "stadium" | "field" | "kit" | "wickets" | "venue">, loader: Loader) {
		this.loader = loader;
		this.tapes = new Tapes(loader.phone);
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
			PlayerKit.load(loader, sides, quality, world.night),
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
		this.bank();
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
		if (this.cast) return [...this.cast];
		if (this.reviewing) return this.filmed;
		return [...this.fieldingSide, ...this.batters.values(), this.umpires.main, this.umpires.leg];
	}

	/** Send everyone off and have only these at the ground, or bring the rest back. Whoever makes them gets rid of them. */
	setCast(cast?: readonly Actor[]) {
		if (!this.cast) {
			for (const a of this.allActors) a.group.visible = false;
			this.ballHolder = undefined;
			this.holdBall();
			this.wickets.striker.reset();
			this.wickets.bowler.reset();
			this.setEnd(false);
		}
		this.cast = cast;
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

	/** Everything that moves by itself. */
	private get loose() {
		return [this.ball.object, ...this.wickets.striker.parts, ...this.wickets.bowler.parts];
	}
	/** Start recording, rebuilding the buffer if the cast has changed. The last ball is packed away, if it said which it was. */
	record(info?: BallInfo) {
		this.bank();
		const actors = this.allActors;
		const key = [...(this.active ?? this.fielders.keys()), ...this.batters.keys()].join();
		if (key !== this.castKey) {
			this.castKey = key;
			this.dropFilmed();
			this.filmed = actors;
			this.recorder = new Recorder(actors, this.loose);
		}
		this.filmedFar = this.farEnd;
		this.info = info;
		this.looks = this.filmed.map((a) => ({ hidden: a.hidden, worn: a.worn }));
		this.glass?.reset();
		this.recorder.start();
	}
	/** Hats and hiding are not in the poses, so they are noted as the recording starts. */
	private looks: Look[] = [];
	/** Pack the last recording away before it is lost. */
	private bank() {
		const { info, recorder, filmed, looks } = this;
		this.info = undefined;
		// Without a delivery there is nothing to see.
		if (!info || !filmed.length || recorder.at("release") === undefined || recorder.duration <= 0) return;
		const { slack, moved } = recorder;
		const cast = filmed.map((a, i): Role => {
			const { costume, side, player } = a;
			const { hidden, worn } = looks[i] as (typeof looks)[number];
			return { costume, side, player, hidden, worn, bat: a.hasBat, main: a === this.umpires.main };
		});
		const { frames, marks } = recorder.take();
		this.tapes.add(
			{
				info,
				cast,
				far: this.filmedFar,
				glass: this.glass?.struck,
				marks,
				moved: moved && { by: moved.by, later: moved.later, who: filmed.indexOf(moved.actor) },
			},
			frames,
			slack,
			(t) => this.matters(t.info),
		);
	}
	/** Let go of every recording. */
	forget() {
		this.info = undefined;
		this.tapes.clear();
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
	/** The ball being recorded, or recorded last. */
	get last(): BallInfo | undefined {
		return this.replayable ? this.info : undefined;
	}
	private get film(): Film {
		return { recorder: this.recorder, cast: this.filmed, far: this.filmedFar, glass: this.glass?.struck };
	}
	/** Everyone at the ground, on camera or not. */
	private get present() {
		return [...this.fielders.values(), ...this.batters.values(), ...this.gone, this.umpires.main, this.umpires.leg];
	}

	/** Swap whoever is out there now for those in the recording, at the end it was made. Call what this returns to swap back. */
	bringBack(): () => void {
		const { farEnd, film, present } = this;
		// Any of them may be wanted for an older recording.
		const still = new Recorder(present, this.loose);
		const poses = still.save();
		const looks = present.map((a) => ({ hidden: a.hidden, worn: a.worn }));
		for (const a of this.allActors) a.group.visible = false;
		this.reviewing = true;
		this.show(film, this.looks);
		return () => {
			this.show(film);
			for (const a of this.filmed) a.group.visible = false;
			this.reviewing = false;
			// Drawing the next frame brings back whoever belongs in it.
			for (const a of this.allActors) a.group.visible = false;
			this.setEnd(farEnd);
			still.restore(poses);
			for (const [i, a] of present.entries()) dress(a, looks[i]);
		};
	}
	/** While everyone is swapped out, a way back to the last recording. Call `bringBack` first. */
	reel(): () => void {
		const { film, looks } = this;
		return () => this.show(film, looks);
	}
	/** Unpack an older ball. What this gives shows it, while everyone is swapped out. */
	async unpack(tape: Tape): Promise<() => void> {
		const frames = await this.tapes.frames(tape);
		return () => {
			const cast = this.assemble(tape.cast);
			const recorder = new Recorder(cast, this.loose);
			recorder.load(frames, tape.marks);
			const { moved, far, glass } = tape;
			if (moved) recorder.moved = { ...moved, actor: cast[moved.who] as Actor };
			this.show({ recorder, cast, far, glass }, tape.cast);
		};
	}
	private show({ recorder, cast, far, glass }: Film, looks: Look[] = []) {
		for (const a of this.filmed) a.group.visible = false;
		this.recorder = recorder;
		this.filmed = cast;
		this.filmedFar = far;
		if (this.glass) this.glass.struck = glass;
		for (const [i, a] of cast.entries()) dress(a, looks[i]);
		this.setEnd(far);
		for (const a of this.extras) if (!cast.includes(a)) a.dispose();
		this.extras = this.extras.filter((a) => cast.includes(a));
	}
	/** Whoever played these parts, with stand-ins for those who have left the ground since. */
	private assemble(roles: readonly Role[]): Actor[] {
		const { main, leg } = this.umpires;
		const here = [...this.present, ...this.extras];
		return roles.map((r) => {
			if (r.costume === "umpire") return r.main ? main : leg;
			const same = (a: Actor) => a.costume === r.costume && a.side === r.side && a.player?.id === r.player?.id;
			const found = here.find(same);
			if (found) return found;
			const a = this.kit.create(r.costume, r.side, r.player);
			if (r.bat) a.giveBat();
			a.group.visible = false;
			this.world.scene.add(a.group);
			this.extras.push(a);
			return a;
		});
	}

	/** Advance animation. `gdt` is game time, `dt` real time. */
	update(gdt: number, dt: number) {
		this.time += dt;
		if (this.replayAt !== undefined) {
			this.recorder.pose(this.replayAt);
			this.glass?.draw(this.replayAt - (this.recorder.at("glass") ?? Infinity));
		} else if (!this.cast) {
			const ball = this.ball.object.visible ? this.ball.position : undefined;
			const cast = this.allActors;
			for (const a of cast)
				a.near = a.hidden
					? []
					: cast.filter((b) => b !== a && !b.hidden && a.group.position.distanceToSquared(b.group.position) < 6);
			makeRoom(cast, gdt);
			for (const a of cast) {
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
		this.forget();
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
	/** How far the drawn actor is from the simulated one on the ground, how fast that is closing, and where the latter was. */
	private readonly off = { x: 0, z: 0 };
	private readonly rate = { x: 0, z: 0 };
	private readonly was = { x: 0, z: 0 };
	private fresh = true;
	constructor(actor: Actor) {
		this.actor = actor;
	}
	/** Remember how far the drawn actor is from where the simulation has it. */
	resync(x: number, z: number) {
		this.off.x = this.actor.group.position.x - x;
		this.off.z = this.actor.group.position.z - z;
		Object.assign(this.was, { x, z });
		this.fresh = true;
	}
	/** Something else has moved them across since. */
	aside() {
		this.off.x = this.actor.group.position.x - this.was.x;
		this.rate.x = 0;
	}
	/** `bias` is how far off the simulated Z to settle. */
	follow(x: number, z: number, heading: number, dt: number, rate = 5, turn = 11, bias = 0) {
		if (dt > 0) {
			const { off, rate: v, was } = this;
			// They set off from the pace they are at, not the one they should have.
			if (this.fresh) {
				if (x === was.x && z === was.z) {
					// No telling yet how fast that is.
					off.x += this.actor.velocity.x * dt;
					off.z += this.actor.velocity.z * dt;
					this.actor.group.position.set(x + off.x, 0, z + off.z);
					return this.actor.face(heading, dt, turn);
				}
				v.x = this.actor.velocity.x - (x - was.x) / dt;
				v.z = this.actor.velocity.z - (z - was.z) / dt;
				this.fresh = false;
			}
			// A critically damped spring, stepped exactly.
			const w = 2 * rate;
			const left = Math.exp(-w * dt);
			for (const [k, to] of [
				["x", 0],
				["z", bias],
			] as const) {
				const gap = off[k] - to;
				const push = (v[k] + w * gap) * dt;
				off[k] = to + (gap + push) * left;
				v[k] = (v[k] - w * push) * left;
			}
			Object.assign(was, { x, z });
		}
		this.actor.group.position.set(x + this.off.x, 0, z + this.off.z);
		this.actor.face(heading, dt, turn);
	}
}
