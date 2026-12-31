import { asset } from "../core/asset.ts";
import { clamp, damp, lerp, smoothstep } from "../core/math.ts";
import type { VenueId } from "../data/venues.ts";
import type { ContactQuality } from "../sim/batting.ts";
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
const SINGLE = ["pad", "applause", "quack"] as const;
export type Sfx = keyof typeof SFX | (typeof SINGLE)[number];
export type Music = "theme" | "intro" | "sting_six" | "sting_four" | "sting_wicket" | "sting_win" | "tension";

const BASE = "/audio/";

// ---------------------------------------------------------------- shaping, kept apart from the sound card

/**
 * What each ground does to its crowd. `open` is the top of what gets through, in Hz: a bowl with a roof keeps the bright
 * end in, and a low open ground lets it go. `drums` is how much of the drumming belongs there.
 */
const GROUND: Record<VenueId, { open: number; drums: number; buzz: number; pulse: number }> = {
	marine: { open: 4200, drums: 1, buzz: 1, pulse: 2.1 },
	shalimar: { open: 3600, drums: 1, buzz: 0.9, pulse: 1.9 },
	lords: { open: 2200, drums: 0.35, buzz: 0.55, pulse: 1.4 },
	mcg: { open: 4800, drums: 0.45, buzz: 1, pulse: 1.7 },
	gully: { open: 5500, drums: 0.65, buzz: 0.6, pulse: 2.3 },
	newlands: { open: 2900, drums: 0.55, buzz: 0.75, pulse: 1.8 },
	colosseum: { open: 3900, drums: 0.65, buzz: 0.95, pulse: 1.7 },
};
/** The crowd at this ground, from settled (0) to unable to watch (1), with a cheer of `swell` on top. */
export function crowdShape(venue: VenueId, tension: number, swell = 0) {
	const g = GROUND[venue];
	const k = clamp(tension, 0, 1);
	const up = clamp(swell, 0, 1);
	return {
		/** Low-pass cut-off in Hz. A tense crowd is a low murmur, and a cheer throws it wide open. */
		cutoff: lerp(g.open * (1 - 0.35 * k), 16000, up),
		/** More of the bed, before cheering. */
		lift: 0.16 * k,
		drums: g.drums,
		/** Level of the rumble under it, and beats of that a second. */
		buzz: 0.2 * g.buzz * smoothstep(0.15, 1, k),
		pulse: g.pulse * (1 + 0.3 * k),
	};
}

/** How much hangs on the next ball, 0-1. `needed` is only there in a chase. */
export function matchTension(o: { ballsLeft: number; balls: number; wicketsLeft: number; needed?: number }): number {
	if (o.ballsLeft <= 0 || o.balls <= 0) return 0;
	// The last six overs, or the last third of a shorter game.
	const late = 1 - clamp(o.ballsLeft / Math.min(36, Math.max(6, o.balls / 3)), 0, 1);
	if (o.needed === undefined) return 0.35 * late;
	if (o.needed <= 0) return 0;
	const rate = (o.needed * 6) / o.ballsLeft;
	// Runs a side could hope to get an over, with this many wickets to spend.
	const fair = 6 + 0.45 * clamp(o.wicketsLeft, 0, 10);
	// Nobody bites their nails over a chase that is won or lost already.
	const alive = smoothstep(2, 6.5, rate) * (1 - smoothstep(fair + 3, fair + 14, rate));
	// Six to win off the last ball is always worth staying for.
	const reach = o.needed <= o.ballsLeft * 6 ? 1 : 0;
	const close = Math.max(alive, o.ballsLeft <= 6 && o.needed <= 12 ? 0.8 : 0) * reach;
	return clamp(close * (0.25 + 0.75 * late), 0, 1);
}

export interface BatShape {
	sample: "bat_hard" | "bat_soft" | "bat_edge";
	gain: number;
	/** Playback rate, which moves the pitch. */
	rate: number;
	filter: { type: BiquadFilterType; frequency: number; gain?: number };
	/** Added on top: a click of willow at `ring` Hz, or a thud down in the handle. */
	ring: { frequency: number; seconds: number; gain: number };
}
/** The sound of the bat, by how well the ball was hit and its speed off the bat in m/s. Undefined when it was not. */
export function batShape(quality: ContactQuality, speed: number): BatShape | undefined {
	if (quality === "miss" || quality === "leave") return undefined;
	const v = clamp(Number.isFinite(speed) ? speed / 34 : 0, 0, 1.2);
	const hard = speed > 21;
	if (quality === "edge")
		// Thin and dry, with no wood behind it.
		return {
			sample: "bat_edge",
			gain: 1,
			rate: 1.12 + 0.08 * v,
			filter: { type: "highpass", frequency: 1100 },
			ring: { frequency: 3400, seconds: 0.018, gain: 0.1 },
		};
	if (quality === "mistimed")
		// Off the toe: it jars instead of ringing.
		return {
			sample: "bat_soft",
			gain: clamp(0.55 + 0.3 * v, 0.55, 0.85),
			rate: 0.8 + 0.05 * v,
			filter: { type: "lowpass", frequency: 1300 + 500 * v },
			ring: { frequency: 125, seconds: 0.07, gain: 0.16 + 0.1 * v },
		};
	const middle = quality === "perfect";
	return {
		sample: hard ? "bat_hard" : "bat_soft",
		gain: hard ? clamp(v, 0.55, 1) : 0.8,
		rate: (middle ? 1.03 : 0.97) + 0.03 * v,
		filter: { type: "peaking", frequency: middle ? 1900 : 1100, gain: middle ? 3 + v : 1 },
		ring: { frequency: middle ? 1250 : 820, seconds: 0.045, gain: (middle ? 0.12 : 0.06) * v },
	};
}

/** Ball into leather, clean, by its speed in km/h. */
export function gloveShape(kmh: number) {
	const k = clamp((kmh - 70) / 80, 0, 1);
	return { gain: 0.1 + 0.2 * k, slap: 900 + 700 * k, thump: 150 - 35 * k, seconds: 0.09 - 0.03 * k };
}
/**
 * The toe of the bat on the turf as the batter waits, by how hard it comes down from 0 to 1. A stumps microphone hears a
 * dull knock, most of it at 150-300 Hz and gone in 40 ms, with a faint click on top.
 */
export function tapShape(hard: number) {
	const h = clamp(hard, 0, 1);
	return { knock: 235, seconds: 0.11, gain: 0.08 + 0.2 * h, turf: 0.2 + 0.3 * h, click: 0.2 + 0.5 * h };
}
/**
 * What the bowler lets out at release. `kmh` is their usual pace and not that of this ball, or a slower one could be
 * heard coming. Spinners only breathe.
 */
export function gruntShape(kmh: number, effort: number) {
	const pace = smoothstep(95, 150, kmh);
	const e = clamp(effort, 0, 1);
	const work = pace * (0.45 + 0.55 * e);
	return {
		breath: 0.015 + 0.06 * work,
		voice: 0.07 * smoothstep(0.3, 1, work),
		seconds: 0.13 + 0.14 * work,
		pitch: 105 + 35 * work,
	};
}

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
	/** The bed goes through `tone`. `rumble` is made here rather than recorded. */
	private tone?: BiquadFilterNode;
	private rumble?: { level: GainNode; beat: OscillatorNode; nodes: AudioScheduledSourceNode[] };
	private hiss?: AudioBuffer;
	private venue: VenueId = "marine";
	private tension = 0;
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
			if (typeof AudioContext === "undefined") return;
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

	private async start(
		path: string,
		bus: Bus,
		gain = 1,
		o: { rate?: number; loop?: boolean; pan?: number; through?: AudioNode } = {},
	) {
		const buffer = await this.load(path);
		const { ctx } = this;
		if (!ctx || !buffer) return undefined;
		const node = ctx.createBufferSource();
		node.buffer = buffer;
		node.loop = o.loop ?? false;
		node.playbackRate.value = o.rate ?? 1;
		const g = ctx.createGain();
		g.gain.value = gain;
		if (o.through) node.connect(o.through).connect(g);
		else node.connect(g);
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
		const rate = name === "quack" ? 1 : 0.96 + Math.random() * 0.08;
		const sound = this.start(file, bus, gain, { rate, pan });
		return () => void sound.then((s) => s?.node.stop());
	}

	/** Bat on ball. `gain` is for a nick so faint that nobody can be sure of it. */
	batImpact(quality: ContactQuality, speed: number, gain = 1) {
		const { ctx } = this;
		const s = batShape(quality, speed);
		if (!ctx || !s) return;
		const filter = this.filter(s.filter.type, s.filter.frequency);
		filter.gain.value = s.filter.gain ?? 0;
		const rate = s.rate * (0.98 + Math.random() * 0.04);
		const file = `sfx/${s.sample}_${this.take(s.sample, SFX[s.sample])}.mp3`;
		void this.start(file, "sfx", s.gain * gain, { rate, through: filter });
		this.knock(s.ring.frequency * (0.96 + Math.random() * 0.08), s.ring.seconds, s.ring.gain * gain);
	}
	/** The batter knocks the bat on the turf, waiting for the ball. */
	batTap(hard: number) {
		if (!this.ctx) return;
		const s = tapShape(hard);
		// No two land quite alike.
		const vary = 0.93 + Math.random() * 0.14;
		this.knock(s.knock * vary, s.seconds, s.gain);
		this.knock(s.knock * 1.9 * vary, s.seconds * 0.7, s.gain * 0.75);
		this.puff(this.filter("lowpass", 620 * vary), s.seconds, s.turf);
		this.puff(this.filter("bandpass", 2100 * vary, 0.8), 0.03, s.click);
	}
	/** The stumps microphone picks up a clean take, `kmh` fast. */
	glovePop(kmh: number) {
		if (!this.ctx) return;
		const s = gloveShape(kmh);
		this.puff(this.filter("bandpass", s.slap, 0.9), s.seconds, s.gain);
		this.knock(s.thump, s.seconds, s.gain * 0.7);
	}
	/** A hard snap followed by overlapping, high-pitched tinkles as the pieces scatter. */
	glassBreak(car = false) {
		const { ctx } = this;
		if (!ctx) return;
		this.knock(320, 0.09, 0.45);
		this.puff(this.filter("highpass", 1850), 0.31, 0.65);
		for (let i = 0; i < 26; i++) {
			const ring = ctx.createOscillator();
			ring.frequency.value = 1750 + Math.random() * 5900;
			const start = ctx.currentTime + (i / 26) ** 2 * 0.63;
			const end = start + 0.08 + Math.random() * 0.23;
			const gain = ctx.createGain();
			gain.gain.setValueAtTime(0.07 * (1 - i / 30), start);
			gain.gain.exponentialRampToValueAtTime(0.0001, end);
			ring.connect(gain).connect(this.buses.sfx);
			ring.start(start);
			ring.stop(end);
		}
		// A startled double chirp from the parked car.
		if (car)
			for (const delay of [0.2, 0.46]) {
				const start = ctx.currentTime + delay;
				const alarm = ctx.createOscillator();
				alarm.type = "triangle";
				alarm.frequency.setValueAtTime(850, start);
				alarm.frequency.exponentialRampToValueAtTime(1560, start + 0.085);
				const gain = ctx.createGain();
				gain.gain.setValueAtTime(0, start);
				gain.gain.linearRampToValueAtTime(0.13, start + 0.012);
				gain.gain.setTargetAtTime(0, start + 0.085, 0.018);
				alarm.connect(gain).connect(this.buses.sfx);
				alarm.start(start);
				alarm.stop(start + 0.18);
			}
	}
	/** The bowler lets go of the ball. `kmh` is their usual pace. */
	exertion(kmh: number, effort: number) {
		const { ctx } = this;
		if (!ctx) return;
		const s = gruntShape(kmh, effort);
		const vary = 0.92 + Math.random() * 0.16;
		this.puff(this.filter("bandpass", 1150 * vary, 0.8), s.seconds, s.breath, 0.03);
		if (s.voice < 0.004) return;
		// A short "huh": a buzz falling in pitch, through the shape of an open mouth.
		const now = ctx.currentTime;
		const o = ctx.createOscillator();
		o.type = "sawtooth";
		o.frequency.setValueAtTime(s.pitch * vary * 1.15, now);
		o.frequency.exponentialRampToValueAtTime(s.pitch * vary * 0.75, now + s.seconds);
		const mouth = this.filter("bandpass", 620 * vary, 1.4);
		o.connect(mouth).connect(this.fade(s.seconds, s.voice, 0.025));
		o.start(now);
		o.stop(now + s.seconds);
	}

	private filter(type: BiquadFilterType, frequency: number, q = 0.7) {
		const f = (this.ctx as AudioContext).createBiquadFilter();
		f.type = type;
		f.frequency.value = frequency;
		f.Q.value = q;
		return f;
	}
	/** Up to `peak` in `attack` seconds, and gone by `seconds`. */
	private fade(seconds: number, peak: number, attack = 0.001) {
		const ctx = this.ctx as AudioContext;
		const g = ctx.createGain();
		g.gain.setValueAtTime(0.0001, ctx.currentTime);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), ctx.currentTime + attack);
		g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + seconds);
		g.connect(this.buses.sfx);
		return g;
	}
	/** Something solid, struck. */
	private knock(frequency: number, seconds: number, gain: number) {
		const ctx = this.ctx as AudioContext;
		const o = ctx.createOscillator();
		o.frequency.setValueAtTime(frequency, ctx.currentTime);
		o.frequency.exponentialRampToValueAtTime(frequency * 0.7, ctx.currentTime + seconds);
		o.connect(this.fade(seconds, gain));
		o.start();
		o.stop(ctx.currentTime + seconds);
	}
	/** A burst of air through a filter. */
	private puff(through: AudioNode, seconds: number, gain: number, attack?: number) {
		const ctx = this.ctx as AudioContext;
		const n = ctx.createBufferSource();
		n.buffer = this.noise();
		n.connect(through).connect(this.fade(seconds, gain, attack));
		n.start(0, Math.random() * 1.5);
		n.stop(ctx.currentTime + seconds);
	}
	/** Two seconds of white noise. */
	private noise() {
		if (this.hiss) return this.hiss;
		const ctx = this.ctx as AudioContext;
		const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
		const d = b.getChannelData(0);
		for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
		this.hiss = b;
		return b;
	}

	/** Hand the microphone over. */
	swapCommentators() {
		this.caller = this.caller === "his" ? "hers" : "his";
	}
	/** One voice at a time: a line only interrupts something less important. The other commentator may `reply`. */
	say(line: Line | undefined, priority = 1, o: { chance?: number; reply?: Line } = {}) {
		if (line && Math.random() < (o.chance ?? 1)) void this.speak(line, this.caller, priority, o.reply);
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
	async enterGround(enclosed = false) {
		if (this.inGround || !this.ctx) return;
		this.inGround = true;
		if (enclosed) {
			this.run = (await this.start("sfx/run_grass.m4a", "sfx", 0, { loop: true }))?.gain;
			return;
		}
		this.startRumble(this.ctx);
		const [bed, dhol, run] = await Promise.all([
			this.start("sfx/crowd_bed.m4a", "crowd", 0, { loop: true }),
			this.start("sfx/crowd_dhol.m4a", "crowd", 0, { loop: true }),
			this.start("sfx/run_grass.m4a", "sfx", 0, { loop: true }),
		]);
		this.bed = bed?.gain;
		if (this.bed && this.tone) {
			this.bed.disconnect();
			this.bed.connect(this.tone);
		}
		this.dhol = dhol?.gain;
		this.run = run?.gain;
	}
	/** Feet and voices from right round the ground, more felt than heard, coming and going together. */
	private startRumble(ctx: AudioContext) {
		this.tone = this.filter("lowpass", crowdShape(this.venue, 0).cutoff, 0.5);
		this.tone.connect(this.buses.crowd);
		const source = ctx.createBufferSource();
		source.buffer = this.noise();
		source.loop = true;
		const swing = ctx.createGain();
		swing.gain.value = 0.6;
		const beat = ctx.createOscillator();
		beat.frequency.value = crowdShape(this.venue, 0).pulse;
		const depth = ctx.createGain();
		depth.gain.value = 0.4;
		beat.connect(depth).connect(swing.gain);
		const level = ctx.createGain();
		level.gain.value = 0;
		source
			.connect(this.filter("bandpass", 210, 0.8))
			.connect(this.filter("lowpass", 420))
			.connect(swing)
			.connect(level)
			.connect(this.buses.crowd);
		source.start();
		beat.start();
		this.rumble = { level, beat, nodes: [source, beat] };
	}
	/** Which ground this is, and how close the match has become, 0-1. The crowd gets there by itself. */
	setTension(venue: VenueId, tension: number) {
		this.venue = venue;
		this.tension = clamp(Number.isFinite(tension) ? tension : 0, 0, 1);
	}
	leaveGround() {
		this.voice?.node?.stop();
		this.voice = undefined;
		for (const n of this.rumble?.nodes ?? []) n.stop();
		for (const g of [this.bed, this.dhol, this.run, this.tone, this.rumble?.level]) g?.disconnect();
		this.bed = this.dhol = this.run = this.tone = this.rumble = undefined;
		this.tension = 0;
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
		const crowd = crowdShape(this.venue, this.tension, this.swell);
		this.bedLevel = damp(this.bedLevel, (0.32 + mood * 0.4 + crowd.lift + this.swell * 0.7) * duck, 3, dt);
		if (this.tone) this.tone.frequency.value = damp(this.tone.frequency.value, crowd.cutoff, 4, dt);
		if (this.rumble) {
			const { level, beat } = this.rumble;
			level.gain.value = damp(level.gain.value, crowd.buzz * duck, 0.8, dt);
			beat.frequency.value = damp(beat.frequency.value, crowd.pulse, 0.8, dt);
		}
		if (this.bed) this.bed.gain.value = this.bedLevel;
		if (this.dhol)
			this.dhol.gain.value = damp(
				this.dhol.gain.value,
				(Math.max(0, mood - 0.35) * 0.5 + this.swell * 0.35) * crowd.drums * duck,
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
