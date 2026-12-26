import { asset } from "../core/asset.ts";
import { clamp, damp } from "../core/math.ts";
import { type Line, type Take, takes, type Voice } from "./lines.ts";

type Bus = "crowd" | "sfx" | "voice" | "music";
export interface Levels {
	master: number;
	crowd: number;
	voice: number;
	music: number;
}

/** Number of takes recorded for each effect or line. */
const SFX = {
	bat_hard: 3,
	bat_soft: 1,
	bat_edge: 1,
	stumps: 2,
	bounce: 2,
	catch: 2,
	roar: 2,
	cheer: 2,
	ooh: 2,
	appeal: 2,
	whoosh: 2,
} as const; // prettier-ignore
const SINGLE = ["pad", "applause"] as const;
export type Sfx = keyof typeof SFX | (typeof SINGLE)[number];
export type Music = "theme" | "intro" | "sting_six" | "sting_four" | "sting_wicket" | "sting_win" | "tension";

const BASE = "/audio/";

/** Crowd, effects, commentary and music on separate faders, with the commentators ducking the rest. */
export class AudioDesk {
	private ctx?: AudioContext;
	private readonly buses = {} as Record<Bus | "master", GainNode>;
	private readonly buffers = new Map<string, Promise<AudioBuffer | undefined>>();
	/** Commentary as downloaded. There is too much of it to keep decoded. */
	private readonly speech = new Map<string, Promise<ArrayBuffer | undefined>>();
	private readonly lastTake = new Map<string, number>();
	/** What is being said. There is no `node` until the recording has loaded. */
	private voice?: { priority: number; ends: number; node?: AudioBufferSourceNode };
	/** Who is calling the match. The other one adds the remarks. */
	private caller: Voice = Math.random() < 0.5 ? "his" : "hers";
	private track?: { name: Music; node: AudioBufferSourceNode; gain: GainNode };
	private bed?: GainNode;
	private dhol?: GainNode;
	private run?: GainNode;
	private bedLevel = 0.3;
	private swell = 0;
	private running = 0;
	private inGround = false;
	/** Told what a commentator is saying, for captions. */
	onLine?: (text: string, seconds: number) => void;
	levels: Levels = { master: 0.9, crowd: 0.8, voice: 1, music: 0.55 };
	muted = false;

	/** Browsers only allow sound after a gesture. Safe to call repeatedly. */
	unlock() {
		if (!this.ctx) {
			const ctx = new AudioContext({ latencyHint: "interactive" });
			this.ctx = ctx;
			const limiter = ctx.createDynamicsCompressor();
			limiter.threshold.value = -8;
			limiter.ratio.value = 8;
			limiter.connect(ctx.destination);
			const master = ctx.createGain();
			master.connect(limiter);
			this.buses.master = master;
			for (const b of ["crowd", "sfx", "voice", "music"] as const) {
				const g = ctx.createGain();
				g.connect(master);
				this.buses[b] = g;
			}
			this.applyLevels();
		}
		if (this.ctx.state === "suspended") void this.ctx.resume();
	}
	applyLevels() {
		if (!this.ctx) return;
		const l = this.levels;
		this.buses.master.gain.value = this.muted ? 0 : l.master;
		this.buses.voice.gain.value = l.voice;
		this.buses.sfx.gain.value = 0.9;
		this.buses.crowd.gain.value = l.crowd;
		this.buses.music.gain.value = l.music;
	}

	private async download(path: string, priority?: RequestPriority) {
		const r = await fetch(asset(BASE + path), { priority });
		if (!r.ok) throw new Error(`${path}: ${r.status}`);
		return r.arrayBuffer();
	}
	// Missing sound should never stop a match.
	private readonly unavailable = (e: unknown) => {
		console.warn("Sound unavailable", e);
		return undefined;
	};
	private load(path: string) {
		let p = this.buffers.get(path);
		if (!p) {
			p = this.download(path)
				.then((b) => this.ctx?.decodeAudioData(b))
				.catch(this.unavailable);
			this.buffers.set(path, p);
		}
		return p;
	}
	private loadSpeech(path: string, priority?: RequestPriority) {
		let p = this.speech.get(path);
		if (!p) {
			p = this.download(path, priority).catch(this.unavailable);
			this.speech.set(path, p);
		}
		return p;
	}
	/** Fetch everything that has to be instant, including what the commentators might say. */
	async preload(lines: Line[]) {
		if (!this.ctx) return;
		const files = [
			...Object.entries(SFX).flatMap(([n, c]) => Array.from({ length: c }, (_, i) => `sfx/${n}_${i + 1}.mp3`)),
			...SINGLE.map((n) => `sfx/${n}.mp3`),
			"sfx/crowd_bed.m4a",
			"sfx/crowd_dhol.m4a",
			"sfx/run_grass.m4a",
		];
		await Promise.all(files.map((f) => this.load(f)));
		for (const l of lines)
			for (const t of [...takes(l, "his"), ...takes(l, "hers")]) void this.loadSpeech(t.file, "low");
	}

	private take(name: string, count: number) {
		let i = 1 + Math.floor(Math.random() * count);
		if (count > 1 && this.lastTake.get(name) === i) i = (i % count) + 1;
		this.lastTake.set(name, i);
		return i;
	}

	private async start(path: string, bus: Bus, gain = 1, o: { rate?: number; loop?: boolean; pan?: number } = {}) {
		const buffer = await this.load(path);
		const { ctx } = this;
		if (!ctx || !buffer) return undefined;
		const node = ctx.createBufferSource();
		node.buffer = buffer;
		node.loop = o.loop ?? false;
		node.playbackRate.value = o.rate ?? 1;
		const g = ctx.createGain();
		g.gain.value = gain;
		node.connect(g);
		if (o.pan) {
			const p = ctx.createStereoPanner();
			p.pan.value = clamp(o.pan, -1, 1);
			g.connect(p);
			p.connect(this.buses[bus]);
		} else g.connect(this.buses[bus]);
		node.start();
		return { node, gain: g };
	}

	sfx(name: Sfx, gain = 1, pan = 0) {
		if (!this.ctx) return;
		const n = (SFX as Record<string, number>)[name];
		const file = n ? `sfx/${name}_${this.take(name, n)}.mp3` : `sfx/${name}.mp3`;
		const bus: Bus = /roar|cheer|ooh|appla/.test(name) ? "crowd" : "sfx";
		void this.start(file, bus, gain, { rate: 0.96 + Math.random() * 0.08, pan });
	}

	/** Hand the microphone over. */
	swapCommentators() {
		this.caller = this.caller === "his" ? "hers" : "his";
	}
	/** One voice at a time: a line only interrupts something less important. The other commentator may `reply`. */
	say(line: Line, priority = 1, o: { chance?: number; reply?: Line } = {}) {
		if (Math.random() < (o.chance ?? 1)) void this.speak(line, this.caller, priority, o.reply);
	}
	private async speak(line: Line, by: Voice, priority: number, reply?: Line) {
		const { ctx } = this;
		if (!ctx || (this.voice && this.speaking && this.voice.priority >= priority)) return;
		this.voice?.node?.stop();
		// Take the microphone now, so that nothing else starts while this loads.
		const voice: NonNullable<typeof this.voice> = { priority, ends: Number.POSITIVE_INFINITY };
		this.voice = voice;
		const other = by === "his" ? "hers" : "his";
		const said = takes(line, by).length ? by : other;
		const options = takes(line, said);
		const { file, text } = options[this.take(`${line} ${said}`, options.length) - 1] as Take;
		const bytes = await this.loadSpeech(file);
		// Decoding uses up the bytes it is given.
		const buffer = bytes && (await ctx.decodeAudioData(bytes.slice(0)).catch(this.unavailable));
		if (this.voice !== voice) return;
		if (!buffer) {
			this.voice = undefined;
			return;
		}
		const node = ctx.createBufferSource();
		node.buffer = buffer;
		node.connect(this.buses.voice);
		node.onended = () => {
			if (this.voice === voice && reply) void this.speak(reply, said === "his" ? "hers" : "his", 1);
		};
		node.start();
		voice.node = node;
		voice.ends = ctx.currentTime + buffer.duration;
		this.onLine?.(text, buffer.duration);
	}
	get speaking() {
		return this.voice !== undefined && this.ctx !== undefined && this.voice.ends > this.ctx.currentTime;
	}

	async music(name: Music | undefined, loop = false) {
		if (!this.ctx) return;
		if (name && this.track?.name === name && loop) return;
		const old = this.track;
		this.track = undefined;
		if (old) {
			old.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.35);
			old.node.stop(this.ctx.currentTime + 2);
		}
		if (!name) return;
		const s = await this.start(`music/${name}.m4a`, "music", 1, { loop });
		if (s) this.track = { name, ...s };
	}

	/** Start or stop the sound of the ground itself. */
	async enterGround() {
		if (this.inGround || !this.ctx) return;
		this.inGround = true;
		const [bed, dhol, run] = await Promise.all([
			this.start("sfx/crowd_bed.m4a", "crowd", 0, { loop: true }),
			this.start("sfx/crowd_dhol.m4a", "crowd", 0, { loop: true }),
			this.start("sfx/run_grass.m4a", "sfx", 0, { loop: true }),
		]);
		this.bed = bed?.gain;
		this.dhol = dhol?.gain;
		this.run = run?.gain;
	}
	leaveGround() {
		this.voice?.node?.stop();
		this.voice = undefined;
		for (const g of [this.bed, this.dhol, this.run]) g?.disconnect();
		this.bed = this.dhol = this.run = undefined;
		this.inGround = false;
	}

	/** A burst of crowd energy that dies away. */
	excite(level: number) {
		this.swell = Math.max(this.swell, level);
	}
	/** Footsteps on the turf, 0-1. */
	footsteps(level: number) {
		this.running = level;
	}
	update(dt: number, mood: number) {
		if (!this.ctx) return;
		this.swell = Math.max(0, this.swell - dt * 0.16);
		const duck = this.speaking ? 0.62 : 1;
		this.bedLevel = damp(this.bedLevel, (0.32 + mood * 0.4 + this.swell * 0.7) * duck, 3, dt);
		if (this.bed) this.bed.gain.value = this.bedLevel;
		if (this.dhol)
			this.dhol.gain.value = damp(
				this.dhol.gain.value,
				(Math.max(0, mood - 0.35) * 0.5 + this.swell * 0.35) * duck,
				1.2,
				dt,
			);
		if (this.run) this.run.gain.value = damp(this.run.gain.value, this.running * 0.55, 8, dt);
		if (this.track) this.track.gain.gain.value = damp(this.track.gain.gain.value, this.speaking ? 0.4 : 1, 4, dt);
	}
	suspend(on: boolean) {
		if (on) void this.ctx?.suspend();
		else void this.ctx?.resume();
	}
}
