import * as THREE from "three";
import { Rng } from "../core/math.ts";
import type { VenueId } from "../data/venues.ts";
import type { Loader } from "./assets.ts";

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
	const c = document.createElement("canvas");
	c.width = w;
	c.height = h;
	return [c, c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D];
}

export function canvasTexture(c: HTMLCanvasElement, srgb = true, repeat = false) {
	const t = new THREE.CanvasTexture(c);
	if (srgb) t.colorSpace = THREE.SRGBColorSpace;
	if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.anisotropy = 8;
	return t;
}

/** Height canvas to tangent-space normals, wrapping at the edges. */
export function normalFromHeight(src: HTMLCanvasElement, strength: number) {
	const { width: w, height: h } = src;
	const d = (src.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, w, h).data;
	const [out, ctx] = canvas(w, h);
	const img = ctx.createImageData(w, h);
	const H = (x: number, y: number) => (d[(((y + h) % h) * w + ((x + w) % w)) * 4] as number) / 255;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const dx = (H(x - 1, y) - H(x + 1, y)) * strength;
			const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
			const l = Math.hypot(dx, dy, 1);
			const i = (y * w + x) * 4;
			img.data[i] = (dx / l) * 127 + 128;
			img.data[i + 1] = (dy / l) * 127 + 128;
			img.data[i + 2] = (1 / l) * 127 + 128;
			img.data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);
	return out;
}

/** Scanned surface detail. Colours are relative to their surroundings, with half grey for no change. */
export interface TurfTextures {
	grass: THREE.Texture;
	grassNormal: THREE.Texture;
	clay: THREE.Texture;
	clayNormal: THREE.Texture;
}
export async function loadTurf(loader: Loader): Promise<TurfTextures> {
	const load = async (n: string) => {
		const t = await loader.texture(`/turf/${n}.webp`, false);
		t.wrapS = t.wrapT = THREE.RepeatWrapping;
		return t;
	};
	const [grass, grassNormal, clay, clayNormal] = await Promise.all(
		["grass", "grass_normal", "clay", "clay_normal"].map(load),
	);
	return { grass, grassNormal, clay, clayNormal } as TurfTextures;
}

/** Rolled clay: colour and height for the 22-yard strip. Canvas covers 3.66 m by 24 m. */
export const PITCH_W = 3.66;
export const PITCH_L = 24;
export function pitchTextures(venue: VenueId) {
	const W = 1024;
	const H = 4096;
	const { seed, base, grass, cracks } = {
		marine: { seed: 21, base: [186, 160, 118], grass: 26000, cracks: 70 },
		shalimar: { seed: 34, base: [196, 158, 112], grass: 7000, cracks: 260 },
		lords: { seed: 59, base: [170, 157, 107], grass: 36500, cracks: 48 },
		mcg: { seed: 71, base: [196, 171, 132], grass: 16000, cracks: 85 },
		newlands: { seed: 127, base: [181, 153, 108], grass: 21000, cracks: 148 },
	}[venue];
	const rng = new Rng(seed);
	const [c, g] = canvas(W, H);
	const [hc, hg] = canvas(W, H);
	const px = (x: number) => (x / PITCH_W + 0.5) * W;
	const pz = (z: number) => (z / PITCH_L + 0.5) * H;

	g.fillStyle = `rgb(${base.join(",")})`;
	g.fillRect(0, 0, W, H);
	hg.fillStyle = "#808080";
	hg.fillRect(0, 0, W, H);

	// Broad patches of moisture and wear.
	for (let i = 0; i < 260; i++) {
		const x = rng.next() * W;
		const y = rng.next() * H;
		const r = rng.range(40, 260);
		const dark = rng.chance(0.5);
		const grd = g.createRadialGradient(x, y, 0, x, y, r);
		grd.addColorStop(0, dark ? "rgba(140,112,74,0.16)" : "rgba(226,204,164,0.16)");
		grd.addColorStop(1, "rgba(0,0,0,0)");
		g.fillStyle = grd;
		g.fillRect(x - r, y - r, r * 2, r * 2);
	}
	// Leftover live grass, thicker on the fresher surface.
	for (let i = 0; i < grass; i++) {
		const x = rng.next() * W;
		const y = rng.next() * H;
		g.strokeStyle = `rgba(${rng.range(96, 142)},${rng.range(116, 150)},${rng.range(62, 84)},${rng.range(0.1, 0.36)})`;
		g.lineWidth = rng.range(0.8, 1.8);
		g.beginPath();
		g.moveTo(x, y);
		g.lineTo(x + rng.gauss() * 3, y + rng.range(4, 13));
		g.stroke();
	}
	// Roller streaks.
	for (let i = 0; i < 90; i++) {
		g.fillStyle = `rgba(${rng.chance(0.5) ? "255,240,210" : "110,86,54"},${rng.range(0.015, 0.05)})`;
		g.fillRect(rng.next() * W, 0, rng.range(3, 46), H);
	}
	// Speckle and grit.
	for (let i = 0; i < 90000; i++) {
		const v = rng.chance(0.5);
		g.fillStyle = v ? "rgba(255,244,220,0.12)" : "rgba(80,58,34,0.14)";
		g.fillRect(rng.next() * W, rng.next() * H, rng.range(1, 2.6), rng.range(1, 2.6));
	}
	// Cracks: a wandering network, far heavier on the dry surface.
	for (let i = 0; i < cracks; i++) {
		let x = rng.next() * W;
		let y = rng.next() * H;
		let a = rng.next() * Math.PI * 2;
		const alpha = rng.range(0.2, cracks < 100 ? 0.34 : 0.55);
		g.beginPath();
		hg.beginPath();
		g.moveTo(x, y);
		hg.moveTo(x, y);
		for (let k = 0; k < rng.range(6, 24); k++) {
			a += rng.gauss() * 0.55;
			x += Math.cos(a) * 14;
			y += Math.sin(a) * 14;
			g.lineTo(x, y);
			hg.lineTo(x, y);
		}
		g.lineWidth = rng.range(0.9, 2.2);
		g.strokeStyle = `rgba(78,56,34,${alpha})`;
		g.stroke();
		hg.lineWidth = 2.6;
		hg.strokeStyle = `rgba(30,30,30,${alpha + 0.2})`;
		hg.stroke();
	}
	// Footmarks: bowlers' landing area and the batters' stance at each end.
	for (const end of [-1, 1]) {
		for (let i = 0; i < 420; i++) {
			const bowler = i % 2 === 0;
			const x = px(bowler ? (rng.chance(0.5) ? 0.62 : -0.62) + rng.gauss() * 0.17 : rng.gauss() * 0.3);
			const y = pz(end * (bowler ? 8.55 : 8.95) + rng.gauss() * 0.36);
			g.save();
			g.translate(x, y);
			g.rotate(rng.gauss() * 0.5);
			g.fillStyle = rng.chance(0.35) ? "rgba(228,206,166,0.1)" : "rgba(104,76,46,0.09)";
			g.beginPath();
			g.ellipse(0, 0, rng.range(9, 20), rng.range(16, 44), 0, 0, Math.PI * 2);
			g.fill();
			g.restore();
			hg.fillStyle = "rgba(70,70,70,0.09)";
			hg.fillRect(x - 6, y - 12, 12, 24);
		}
	}
	// Painted creases, scuffed where people stand.
	const line = (x0: number, z0: number, x1: number, z1: number) => {
		const w = Math.max(Math.abs(px(x1) - px(x0)), 0.05 * (W / PITCH_W));
		const h = Math.max(Math.abs(pz(z1) - pz(z0)), 0.05 * (H / PITCH_L));
		const X = Math.min(px(x0), px(x1)) - (x0 === x1 ? w / 2 : 0);
		const Y = Math.min(pz(z0), pz(z1)) - (z0 === z1 ? h / 2 : 0);
		g.fillStyle = "rgba(250,250,246,0.94)";
		g.fillRect(X, Y, w, h);
		for (let i = 0; i < (w * h) / 60; i++) {
			g.fillStyle = `rgba(${base.join(",")},${rng.range(0.1, 0.55)})`;
			g.fillRect(X + rng.next() * w, Y + rng.next() * h, rng.range(1, 5), rng.range(1, 5));
		}
	};
	for (const e of [-1, 1]) {
		line(-1.32, e * 10.06, 1.32, e * 10.06);
		line(-1.83, e * 8.84, 1.83, e * 8.84);
		for (const x of [-1.32, 1.32]) line(x, e * 8.84, x, e * 11.4);
		// Wide guidelines.
		for (const x of [-0.89, 0.89]) line(x, e * 8.84, x, e * 9.5);
	}
	for (let i = 0; i < 60000; i++) {
		const v = 128 + rng.gauss() * 16;
		hg.fillStyle = `rgb(${v},${v},${v})`;
		hg.fillRect(rng.next() * W, rng.next() * H, 2.4, 2.4);
	}
	return { map: canvasTexture(c), normal: canvasTexture(normalFromHeight(hc, 1.6), false) };
}

/** Invented sponsors for the LED boards. */
const SPONSORS: [string, string, string][] = [
	["EDEN CRICKET", "#07130d", "#ffffff"],
	["MONSOON AIR", "#0b4fd8", "#ffffff"],
	["NIMBU SODA", "#d6ff3b", "#08361f"],
	["BOLT TYRES", "#ffb400", "#1a1a1a"],
	["KINDAWORKS", "#ffffff", "#e0301e"],
	["CHAI & CO", "#6b2a12", "#ffd9a0"],
	["PEPPERCORN BANK", "#0b7a5c", "#ffffff"],
	["TIFFIN TELECOM", "#c4144d", "#ffffff"],
];
export function ledStrip() {
	const W = 4096;
	const H = 128;
	const [c, g] = canvas(W, H);
	const w = W / SPONSORS.length;
	g.textAlign = "center";
	g.textBaseline = "middle";
	SPONSORS.forEach(([name, bg, ink], i) => {
		const grd = g.createLinearGradient(i * w, 0, (i + 1) * w, 0);
		grd.addColorStop(0, bg);
		grd.addColorStop(0.5, bg);
		grd.addColorStop(1, `color-mix(in srgb, ${bg}, black 25%)`);
		g.fillStyle = grd;
		g.fillRect(i * w, 0, w, H);
		g.fillStyle = ink;
		g.font = `italic 800 ${name.length > 12 ? 60 : 80}px "Barlow Condensed", sans-serif`;
		g.fillText(name, (i + 0.5) * w, H / 2 + 5);
	});
	return canvasTexture(c, true, true);
}
