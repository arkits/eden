// Eden's original score. Every sound is synthesised here from oscillators and noise: no samples.
// `npm run music` renders the cues and encodes them with ffmpeg into public/audio/music.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SR = 44100;
const OUT = fileURLToPath(new URL("../../public/audio/music/", import.meta.url));
const TAU = Math.PI * 2;

let seed = 7;
const rnd = () => {
	seed = (seed * 1664525 + 1013904223) >>> 0;
	return seed / 4294967296;
};
const noise = () => rnd() * 2 - 1;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

class Track {
	constructor(seconds, tail = 4) {
		this.body = Math.round(seconds * SR);
		this.n = this.body + Math.round(tail * SR);
		this.L = new Float32Array(this.n);
		this.R = new Float32Array(this.n);
		this.sendL = new Float32Array(this.n);
		this.sendR = new Float32Array(this.n);
		this.kicks = [];
	}
	add(t, buf, gain = 1, pan = 0, send = 0) {
		const s = Math.round(t * SR);
		const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
		const gr = gain * Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
		for (let i = 0; i < buf.length; i++) {
			const j = s + i;
			if (j < 0 || j >= this.n) continue;
			this.L[j] += buf[i] * gl;
			this.R[j] += buf[i] * gr;
			this.sendL[j] += buf[i] * gl * send;
			this.sendR[j] += buf[i] * gr * send;
		}
	}
}

const env = (t, dur, a, d, s, r) => {
	if (t < 0) return 0;
	if (t < a) return t / a;
	if (t < a + d) return 1 - ((1 - s) * (t - a)) / d;
	if (t < dur) return s;
	return Math.max(0, s * (1 - (t - dur) / r));
};

// Topology-preserving state-variable low-pass, cutoff may move per sample.
function lowpass(buf, cutoff, q = 0.7) {
	let ic1 = 0;
	let ic2 = 0;
	const k = 1 / q;
	for (let i = 0; i < buf.length; i++) {
		const fc = Math.min(typeof cutoff === "function" ? cutoff(i / SR) : cutoff, SR * 0.45);
		const g = Math.tan((Math.PI * fc) / SR);
		const a1 = 1 / (1 + g * (g + k));
		const v3 = buf[i] - ic2;
		const v1 = a1 * ic1 + g * a1 * v3;
		const v2 = ic2 + g * a1 * ic1 + g * g * a1 * v3;
		ic1 = 2 * v1 - ic1;
		ic2 = 2 * v2 - ic2;
		buf[i] = v2;
	}
	return buf;
}
function highpass(buf, fc) {
	const a = Math.exp((-TAU * fc) / SR);
	let lp = 0;
	for (let i = 0; i < buf.length; i++) {
		lp = buf[i] * (1 - a) + lp * a;
		buf[i] -= lp;
	}
	return buf;
}
const saw = (ph, dt) => {
	const p = ph - Math.floor(ph);
	let v = 2 * p - 1;
	if (p < dt) {
		const x = p / dt;
		v -= x + x - x * x - 1;
	} else if (p > 1 - dt) {
		const x = (p - 1) / dt;
		v -= x * x + x + x + 1;
	}
	return v;
};

// --- instruments ------------------------------------------------------------------------------

function strings(midi, dur, { a = 0.05, r = 0.25, bright = 2600, voices = 7, spread = 0.12 } = {}) {
	const n = Math.round((dur + r) * SR);
	const out = new Float32Array(n);
	for (let v = 0; v < voices; v++) {
		const det = ((v / (voices - 1)) * 2 - 1) * spread;
		const dt = hz(midi + det) / SR;
		let ph = rnd();
		const vibRate = 4.8 + rnd() * 0.8;
		const vibPh = rnd() * TAU;
		for (let i = 0; i < n; i++) {
			const t = i / SR;
			const vib = 1 + Math.min(t / 0.6, 1) * 0.0025 * Math.sin(TAU * vibRate * t + vibPh);
			ph += dt * vib;
			out[i] += saw(ph, dt) / voices;
		}
	}
	lowpass(out, (t) => bright * (0.35 + 0.65 * Math.min(1, t / (a * 2 + 0.01))), 0.8);
	for (let i = 0; i < n; i++) out[i] *= env(i / SR, dur, a, 0.1, 0.85, r);
	return out;
}
const stab = (midi, dur = 0.12, bright = 3200) =>
	strings(midi, dur, { a: 0.006, r: 0.09, bright, voices: 5, spread: 0.09 });

function brass(midi, dur, power = 1) {
	const n = Math.round((dur + 0.3) * SR);
	const out = new Float32Array(n);
	for (const det of [-0.07, 0, 0.06]) {
		const dt = hz(midi + det) / SR;
		let ph = rnd();
		for (let i = 0; i < n; i++) {
			const t = i / SR;
			const scoop = 2 ** ((-0.35 * Math.exp(-t * 28)) / 12);
			ph += dt * scoop * (1 + 0.003 * Math.sin(TAU * 5.3 * t) * Math.min(1, t));
			out[i] += saw(ph, dt) * 0.33;
		}
	}
	const top = hz(midi) * (3 + 7 * power);
	lowpass(out, (t) => 250 + top * Math.min(1, t / 0.07) * (0.55 + 0.45 * Math.exp(-t * 2.2)), 1.1);
	for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * 1.6) * env(i / SR, dur, 0.035, 0.18, 0.78, 0.28);
	return out;
}

// Karplus-Strong with a buzzing bridge: a sitar-like pluck.
function pluck(midi, dur, { buzz = 0.5, damp = 0.4965, bend = 0 } = {}) {
	const n = Math.round(dur * SR);
	const out = new Float32Array(n);
	const base = SR / hz(midi);
	const len = Math.ceil(base * 1.3) + 4;
	const line = new Float32Array(len);
	for (let i = 0; i < len; i++) line[i] = noise();
	lowpass(line, 5200);
	let w = 0;
	let prev = 0;
	for (let i = 0; i < n; i++) {
		const t = i / SR;
		const d = base * 2 ** (-(bend * Math.sin(Math.min(1, t / 0.22) * Math.PI)) / 12);
		let rp = w - d;
		while (rp < 0) rp += len;
		const i0 = Math.floor(rp);
		const f = rp - i0;
		const s = line[i0 % len] * (1 - f) + line[(i0 + 1) % len] * f;
		let y = (s + prev) * damp + s * (0.998 - 2 * damp);
		prev = s;
		if (y > 0) y -= buzz * 0.04 * y * y;
		line[w] = y;
		w = (w + 1) % len;
		out[i] = Math.tanh((s + buzz * Math.max(0, s) ** 2) * 1.4) * Math.min(1, (dur - t) / 0.05);
	}
	return highpass(out, 120);
}

function drum({ f0, f1, sweep, decay, click = 0.4, body = 1, tone2 = 0, noiseAmt = 0, noiseHz = 1500, dur }) {
	const n = Math.round(dur * SR);
	const out = new Float32Array(n);
	const nz = new Float32Array(n);
	let ph = 0;
	for (let i = 0; i < n; i++) {
		const t = i / SR;
		ph += (f1 + (f0 - f1) * Math.exp(-t * sweep)) / SR;
		out[i] =
			body * Math.sin(TAU * ph) * Math.exp(-t * decay) + tone2 * Math.sin(TAU * ph * 1.59) * Math.exp(-t * decay * 1.8);
		nz[i] = noise() * (noiseAmt * Math.exp(-t * decay * 1.6) + click * Math.exp(-t * 420));
	}
	lowpass(nz, noiseHz);
	for (let i = 0; i < n; i++) out[i] = Math.tanh((out[i] + nz[i]) * 1.5) * Math.min(1, i / 30);
	return out;
}
const kick = () => drum({ f0: 170, f1: 46, sweep: 38, decay: 7, click: 0.7, noiseHz: 3800, dur: 0.5 });
const taiko = (g = 1) =>
	drum({ f0: 120 * g, f1: 62 * g, sweep: 16, decay: 4.2, noiseAmt: 0.45, noiseHz: 900, click: 0.8, dur: 1.2 });
const dholLo = () =>
	drum({ f0: 135, f1: 78, sweep: 14, decay: 9, tone2: 0.35, noiseAmt: 0.2, noiseHz: 1100, click: 0.8, dur: 0.5 });
const dholHi = () =>
	drum({ f0: 420, f1: 345, sweep: 40, decay: 24, tone2: 0.6, noiseAmt: 0.7, noiseHz: 5200, click: 1.1, dur: 0.22 });
const tablaNa = () =>
	drum({ f0: 415, f1: 392, sweep: 60, decay: 13, tone2: 0.55, noiseAmt: 0.15, noiseHz: 6000, click: 0.9, dur: 0.4 });
const tablaGe = () => drum({ f0: 78, f1: 128, sweep: 11, decay: 8.5, tone2: 0.1, click: 0.5, noiseHz: 1800, dur: 0.5 });

function snare() {
	const out = drum({ f0: 240, f1: 185, sweep: 30, decay: 17, noiseAmt: 0, dur: 0.35 });
	const nz = new Float32Array(out.length);
	for (let i = 0; i < nz.length; i++) nz[i] = noise() * Math.exp((-i / SR) * 17);
	highpass(nz, 1700);
	for (let i = 0; i < out.length; i++) out[i] = out[i] * 0.55 + nz[i] * 0.8;
	return out;
}
function hat(decay = 60) {
	const out = new Float32Array(Math.round((6 / decay) * SR));
	for (let i = 0; i < out.length; i++) out[i] = noise() * Math.exp((-i / SR) * decay);
	return highpass(highpass(out, 7500), 7500);
}
function clap() {
	const out = new Float32Array(Math.round(0.3 * SR));
	for (const o of [0, 0.011, 0.021]) {
		const s = Math.round(o * SR);
		for (let i = s; i < out.length; i++) out[i] += noise() * Math.exp((-(i - s) / SR) * (o > 0.02 ? 20 : 130)) * 0.6;
	}
	return highpass(lowpass(out, 5200), 800);
}
function crash(dur = 3) {
	const out = new Float32Array(Math.round(dur * SR));
	for (let i = 0; i < out.length; i++) out[i] = noise() * Math.exp((-i / SR) * (4.6 / dur));
	return highpass(out, 4200);
}
function riser(dur) {
	const out = new Float32Array(Math.round(dur * SR));
	for (let i = 0; i < out.length; i++) out[i] = noise() * (i / out.length) ** 2.4;
	return highpass(
		lowpass(out, (t) => 500 + 9000 * (t / dur) ** 2, 1.6),
		300,
	);
}
function boom() {
	return drum({ f0: 95, f1: 32, sweep: 5, decay: 1.7, noiseAmt: 0.4, noiseHz: 400, click: 0.7, dur: 2.8 });
}
function bass(midi, dur) {
	const n = Math.round((dur + 0.05) * SR);
	const out = new Float32Array(n);
	const f = hz(midi);
	const dt = f / SR;
	let p1 = 0;
	let p2 = 0.3;
	for (let i = 0; i < n; i++) {
		p1 += dt * 1.003;
		p2 += dt * 0.997;
		out[i] = 0.5 * saw(p1, dt) + 0.5 * saw(p2, dt);
	}
	lowpass(out, (t) => 160 + 1300 * Math.exp(-t * 11), 1.3);
	for (let i = 0; i < n; i++) {
		const t = i / SR;
		out[i] = Math.tanh((out[i] + 0.8 * Math.sin(TAU * f * t)) * 1.3) * env(t, dur, 0.004, 0.06, 0.8, 0.045);
	}
	return out;
}
function choir(midi, dur) {
	const n = Math.round((dur + 0.8) * SR);
	const src = strings(midi, dur, { a: 0.35, r: 0.8, bright: 6000, voices: 6, spread: 0.18 });
	const out = new Float32Array(n);
	for (const [f, g] of [
		[640, 1],
		[1080, 0.55],
		[2500, 0.2],
	]) {
		const r = Math.exp((-Math.PI * 95) / SR);
		const c = 2 * r * Math.cos((TAU * f) / SR);
		let y1 = 0;
		let y2 = 0;
		for (let i = 0; i < n; i++) {
			const y = (src[i] ?? 0) * (1 - r) + c * y1 - r * r * y2;
			y2 = y1;
			y1 = y;
			out[i] += y * g * 2.6;
		}
	}
	return out;
}

// --- mix bus ----------------------------------------------------------------------------------

function reverb(inp, decay, seedOffset) {
	const combs = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116].map((d) => Math.round(d * 1.55) + seedOffset);
	const out = new Float32Array(inp.length);
	for (const d of combs) {
		const line = new Float32Array(d);
		const fb = 10 ** ((-3 * d) / (decay * SR));
		let w = 0;
		let lp = 0;
		for (let i = 0; i < inp.length; i++) {
			const y = line[w];
			lp = y * 0.72 + lp * 0.28;
			line[w] = inp[i] + lp * fb;
			w = (w + 1) % d;
			out[i] += y * 0.125;
		}
	}
	for (const d of [556, 441, 341, 225].map((x) => x + seedOffset)) {
		const line = new Float32Array(d);
		let w = 0;
		for (let i = 0; i < out.length; i++) {
			const y = line[w];
			const x = out[i];
			line[w] = x + y * 0.5;
			out[i] = y - x * 0.5;
			w = (w + 1) % d;
		}
	}
	return highpass(out, 180);
}

function render(name, track, { loop = false, wet = 0.9, decay = 2.4, gain = 1 } = {}) {
	const { n, body } = track;
	const wl = reverb(track.sendL, decay, 0);
	const wr = reverb(track.sendR, decay, 23);
	const L = new Float32Array(n);
	const R = new Float32Array(n);
	const duck = new Float32Array(n).fill(1);
	for (const k of track.kicks) {
		const s = Math.round(k * SR);
		for (let i = 0; i < 0.2 * SR && s + i < n; i++) duck[s + i] = Math.min(duck[s + i], 0.72 + (0.28 * i) / (0.2 * SR));
	}
	let peak = 0;
	for (let i = 0; i < n; i++) {
		L[i] = Math.tanh((track.L[i] * duck[i] + wl[i] * wet) * 0.85 * gain);
		R[i] = Math.tanh((track.R[i] * duck[i] + wr[i] * wet) * 0.85 * gain);
		peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
	}
	let len = n;
	if (loop) {
		// Fold the reverb tail back onto the head so the loop point is seamless.
		for (let i = body; i < n; i++) {
			L[i - body] += L[i];
			R[i - body] += R[i];
		}
		len = body;
	}
	const pcm = Buffer.alloc(44 + len * 4);
	pcm.write("RIFF", 0);
	pcm.writeUInt32LE(36 + len * 4, 4);
	pcm.write("WAVEfmt ", 8);
	pcm.writeUInt32LE(16, 16);
	pcm.writeUInt16LE(1, 20);
	pcm.writeUInt16LE(2, 22);
	pcm.writeUInt32LE(SR, 24);
	pcm.writeUInt32LE(SR * 4, 28);
	pcm.writeUInt16LE(4, 32);
	pcm.writeUInt16LE(16, 34);
	pcm.write("data", 36);
	pcm.writeUInt32LE(len * 4, 40);
	const norm = 0.89 / Math.max(peak, 0.01);
	for (let i = 0; i < len; i++) {
		pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] * norm)) * 32767), 44 + i * 4);
		pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] * norm)) * 32767), 46 + i * 4);
	}
	const wav = `${OUT}${name}.wav`;
	writeFileSync(wav, pcm);
	execFileSync("ffmpeg", ["-v", "error", "-y", "-i", wav, "-c:a", "aac", "-b:a", "160k", `${OUT}${name}.m4a`]);
	rmSync(wav);
	console.log(`${name}.m4a  ${(len / SR).toFixed(1)}s`);
}

// --- composition ------------------------------------------------------------------------------
// Theme "Floodlights": D minor with a flattened second (Eb) as colour, 126 bpm, 4/4.

const BPM = 126;
const B = 60 / BPM;
const S = B / 4;

// Two four-bar phrases: [step, midi, length in steps]
const THEME = [
	[0, 74, 3],
	[3, 74, 1],
	[4, 77, 4],
	[8, 81, 6],
	[14, 79, 2],
	[16, 77, 3],
	[19, 76, 1],
	[20, 77, 4],
	[24, 74, 8],
	[32, 74, 3],
	[35, 75, 1],
	[36, 77, 4],
	[40, 82, 6],
	[46, 81, 2],
	[48, 79, 4],
	[52, 77, 2],
	[54, 76, 2],
	[56, 81, 8],
]; // prettier-ignore
const THEME_B = [
	[0, 86, 6],
	[6, 84, 2],
	[8, 82, 4],
	[12, 81, 4],
	[16, 82, 6],
	[22, 81, 2],
	[24, 79, 4],
	[28, 77, 4],
	[32, 79, 4],
	[36, 81, 2],
	[38, 82, 2],
	[40, 81, 4],
	[44, 77, 4],
	[48, 76, 4],
	[52, 79, 4],
	[56, 74, 8],
]; // prettier-ignore
const CHORDS_A = [
	[50, 57, 62, 65],
	[46, 53, 58, 62],
	[43, 50, 58, 62],
	[45, 52, 57, 61],
];
const CHORDS_B = [
	[46, 53, 58, 65],
	[48, 55, 60, 64],
	[50, 57, 62, 65],
	[45, 52, 57, 61],
];

function percussion(tr, t0, bars, { full = true, dhol = true } = {}) {
	const K = [0, 6, 10];
	const DL = [0, 3, 6, 8, 11, 14];
	const DH = [2, 4, 5, 7, 10, 12, 13, 15];
	for (let b = 0; b < bars; b++) {
		const bt = t0 + b * 4 * B;
		if (full) {
			for (const s of K) {
				tr.add(bt + s * S, kick(), 0.62, 0, 0.02);
				tr.kicks.push(bt + s * S);
			}
			for (const s of [4, 12]) {
				tr.add(bt + s * S, snare(), 0.3, 0.05, 0.18);
				tr.add(bt + s * S, clap(), 0.24, -0.1, 0.22);
			}
			for (let s = 0; s < 16; s += 2)
				tr.add(bt + s * S, hat(s % 4 === 2 ? 26 : 70), 0.09 + (s % 4 === 2 ? 0.05 : 0), 0.35, 0.03);
		}
		if (dhol) {
			for (const s of DL) tr.add(bt + s * S + rnd() * 0.004, dholLo(), 0.3 + rnd() * 0.06, -0.25, 0.12);
			for (const s of DH)
				tr.add(bt + s * S + rnd() * 0.004, dholHi(), 0.13 + (s % 4 === 0 ? 0.08 : 0) + rnd() * 0.04, 0.3, 0.12);
		}
		if (b % 4 === 3) {
			for (let k = 0; k < 6; k++) tr.add(bt + (13 + k * 0.5) * S, dholHi(), 0.12 + k * 0.03, 0.3 - k * 0.1, 0.15);
			tr.add(bt + 14 * S, taiko(1.2), 0.4, -0.3, 0.25);
			tr.add(bt + 15 * S, taiko(1), 0.45, 0.3, 0.25);
		}
	}
}
function harmony(tr, t0, chords, { ostinato = true, pad = 0.12, low = true, choirGain = 0 } = {}) {
	chords.forEach((c, b) => {
		const bt = t0 + b * 4 * B;
		for (const m of c)
			tr.add(bt, strings(m + 12, 4 * B - 0.05, { a: 0.12, r: 0.5, bright: 1900 }), pad, (rnd() - 0.5) * 0.9, 0.45);
		if (choirGain)
			for (const m of c.slice(1)) tr.add(bt, choir(m + 12, 4 * B - 0.2), choirGain, (rnd() - 0.5) * 0.8, 0.6);
		if (ostinato) {
			const arp = [c[2], c[3], c[2] + 12, c[3], c[1] + 12, c[3], c[2] + 12, c[3]];
			for (let s = 0; s < 16; s++) {
				const accent = s % 8 === 0 || s % 8 === 3 || s % 8 === 6;
				tr.add(
					bt + s * S,
					stab(arp[s % 8] + 12, 0.08, accent ? 4200 : 2300),
					accent ? 0.2 : 0.11,
					s % 2 ? 0.4 : -0.4,
					0.22,
				);
			}
		}
		if (low)
			for (const [s, l] of [
				[0, 3],
				[3, 3],
				[6, 2],
				[8, 3],
				[11, 3],
				[14, 2],
			])
				tr.add(bt + s * S, bass(c[0] - 12, l * S * 0.88), 0.34);
	});
}
function melody(tr, t0, notes, { brassGain = 0.3, sitar = 0, octave = 0, stringsGain = 0 } = {}) {
	for (const [s, m, l] of notes) {
		const t = t0 + s * S;
		const d = l * S * 0.94;
		if (brassGain) {
			tr.add(t, brass(m - 12 + octave, d, 1), brassGain, -0.15, 0.32);
			tr.add(t, brass(m - 24 + octave, d, 0.7), brassGain * 0.7, 0.2, 0.28);
		}
		if (stringsGain) tr.add(t, strings(m + octave, d, { a: 0.03, r: 0.2, bright: 5200 }), stringsGain, 0.1, 0.4);
		if (sitar) tr.add(t, pluck(m + octave, Math.max(d * 1.5, 0.5), { bend: l >= 4 ? 0.6 : 0 }), sitar, 0.2, 0.35);
	}
}

function menuTheme() {
	const bars = 32;
	const tr = new Track(bars * 4 * B, 5);
	const at = (b) => b * 4 * B;
	// Intro: tabla, drone and sitar under stadium-sized space.
	for (let b = 0; b < 8; b++) {
		for (const [s, f] of [
			[0, tablaGe],
			[2, tablaNa],
			[3, tablaNa],
			[6, tablaGe],
			[8, tablaNa],
			[10, tablaGe],
			[11, tablaNa],
			[13, tablaNa],
			[14, tablaGe],
		])
			tr.add(at(b) + s * S, f(), 0.24, f === tablaNa ? 0.25 : -0.2, 0.25);
		if (b % 2 === 0) tr.add(at(b), boom(), 0.38, 0, 0.3);
	}
	for (const m of [38, 45, 50]) tr.add(0, strings(m, at(8), { a: 2, r: 1, bright: 900 }), 0.12, (m - 45) / 20, 0.5);
	melody(tr, at(0), THEME, { brassGain: 0, sitar: 0.24, octave: -12 });
	harmony(tr, at(4), CHORDS_A, { low: false, pad: 0.08 });
	melody(tr, at(4), THEME, { brassGain: 0.08, sitar: 0.24 });
	tr.add(at(8) - 2.2, riser(2.2), 0.24, 0, 0.3);
	// Main statement.
	for (let k = 0; k < 2; k++) {
		const b = 8 + k * 4;
		tr.add(at(b), crash(), 0.2, k ? 0.3 : -0.3, 0.3);
		if (!k) tr.add(at(b), boom(), 0.55, 0, 0.2);
		harmony(tr, at(b), CHORDS_A, { pad: 0.11 });
		melody(tr, at(b), THEME, { brassGain: 0.27, stringsGain: k ? 0.09 : 0 });
	}
	percussion(tr, at(8), 8);
	// Lift.
	tr.add(at(16), crash(), 0.2, 0, 0.3);
	harmony(tr, at(16), CHORDS_B, { pad: 0.12, choirGain: 0.1 });
	harmony(tr, at(20), CHORDS_B, { pad: 0.12, choirGain: 0.13 });
	melody(tr, at(16), THEME_B, { brassGain: 0.24, stringsGain: 0.09, octave: -12 });
	melody(tr, at(20), THEME_B, { brassGain: 0.25, stringsGain: 0.12, octave: 0 });
	percussion(tr, at(16), 8);
	// Breakdown back to the sitar so the loop returns naturally.
	tr.add(at(24), boom(), 0.55, 0, 0.35);
	percussion(tr, at(24), 4, { full: false });
	harmony(tr, at(24), CHORDS_A, { pad: 0.1, low: false });
	melody(tr, at(24), THEME, { brassGain: 0, sitar: 0.27 });
	harmony(tr, at(28), CHORDS_A, { pad: 0.13, ostinato: false, low: false, choirGain: 0.1 });
	for (let b = 28; b < 32; b++) for (const s of [0, 6, 8]) tr.add(at(b) + s * S, taiko(), 0.42, s ? 0.2 : -0.2, 0.35);
	render("theme", tr, { loop: true });
}

function matchIntro() {
	const tr = new Track(8 * 4 * B, 3.5);
	const at = (b) => b * 4 * B;
	tr.add(0, boom(), 0.7, 0, 0.3);
	tr.add(0, crash(), 0.2, 0, 0.3);
	harmony(tr, 0, CHORDS_A, { pad: 0.12 });
	melody(tr, 0, THEME, { brassGain: 0.29, stringsGain: 0.07 });
	percussion(tr, 0, 8);
	harmony(tr, at(4), CHORDS_B, { pad: 0.12, choirGain: 0.12 });
	melody(tr, at(4), THEME_B, { brassGain: 0.27, stringsGain: 0.11 });
	tr.add(at(4), crash(), 0.18, 0.2, 0.3);
	for (const m of [38, 50, 57, 62, 66]) tr.add(at(8), brass(m, 1.6, 1), 0.2, (m - 52) / 40, 0.5);
	tr.add(at(8), boom(), 0.7, 0, 0.3);
	tr.add(at(8), crash(), 0.22, 0, 0.3);
	render("intro", tr);
}

function sting(name, chord, line, big) {
	const tr = new Track(big ? 3.4 : 2.4, 2.2);
	tr.add(0, big ? boom() : taiko(), 0.7, 0, 0.3);
	tr.add(0, crash(big ? 3 : 1.6), 0.2, 0, 0.3);
	for (const [s, m, l] of line) {
		tr.add(s * S, brass(m, l * S, 1), 0.34, -0.1, 0.35);
		tr.add(s * S, strings(m + 12, l * S, { a: 0.01, bright: 5000 }), 0.14, 0.2, 0.4);
	}
	const end = line.at(-1)[0] * S;
	for (const m of chord) tr.add(end, brass(m, big ? 1.4 : 0.8, 0.9), 0.17, (m - 55) / 30, 0.45);
	for (const s of [0, 2, 3, 4, 6, 7, 8]) if (s * S <= end) tr.add(s * S, dholHi(), 0.2, 0.3, 0.2);
	for (const s of [0, 3, 6]) if (s * S <= end) tr.add(s * S, dholLo(), 0.4, -0.2, 0.2);
	tr.add(end, taiko(), 0.6, 0, 0.3);
	render(name, tr);
}

// Tension bed for close finishes: heartbeat toms and a low string pulse.
function tension() {
	const tr = new Track(8 * 4 * B, 3);
	for (let b = 0; b < 8; b++) {
		const bt = b * 4 * B;
		const root = b % 4 === 3 ? 39 : 38;
		for (let s = 0; s < 16; s++)
			tr.add(
				bt + s * S,
				stab(root + 12 + (s % 4 === 3 ? 12 : 0), 0.07, 1500),
				s % 4 ? 0.09 : 0.17,
				s % 2 ? 0.3 : -0.3,
				0.2,
			);
		for (const s of [0, 1.5, 8, 9.5]) tr.add(bt + s * S, taiko(0.9), s % 8 ? 0.24 : 0.42, 0, 0.25);
		if (b % 2 === 0)
			for (const m of [root + 24, root + 31])
				tr.add(bt, strings(m, 7.6 * B, { a: 1.4, r: 0.9, bright: 1500 }), 0.12, m % 2 ? 0.4 : -0.4, 0.5);
	}
	render("tension", tr, { loop: true, gain: 0.9 });
}

mkdirSync(OUT, { recursive: true });
menuTheme();
matchIntro();
sting(
	"sting_six",
	[50, 57, 62, 66],
	[
		[0, 62, 2],
		[2, 62, 1],
		[3, 65, 1],
		[4, 69, 3],
		[7, 67, 1],
		[8, 74, 14],
	],
	true,
); // prettier-ignore
sting(
	"sting_four",
	[50, 57, 62, 66],
	[
		[0, 62, 2],
		[2, 65, 2],
		[4, 69, 9],
	],
	false,
);
sting(
	"sting_wicket",
	[38, 45, 50, 53],
	[
		[0, 65, 3],
		[3, 63, 1],
		[4, 62, 2],
		[6, 57, 2],
		[8, 50, 13],
	],
	true,
);
sting(
	"sting_win",
	[50, 57, 62, 66, 69],
	[
		[0, 62, 2],
		[2, 64, 2],
		[4, 66, 4],
		[8, 69, 2],
		[10, 71, 2],
		[12, 74, 16],
	],
	true,
); // prettier-ignore
tension();
