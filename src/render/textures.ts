import * as THREE from "three";
import { Rng } from "../core/math.ts";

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

/** Tileable turf: thousands of blade strokes, drawn dark to light. Returns shading and height. */
export function grassTiles(size = 1024) {
	const rng = new Rng(11);
	const [c, g] = canvas(size, size);
	g.fillStyle = "#4a4a4a";
	g.fillRect(0, 0, size, size);
	g.lineCap = "round";
	const n = 26000;
	for (let i = 0; i < n; i++) {
		const k = i / n;
		const x = rng.next() * size;
		const y = rng.next() * size;
		const a = rng.gauss() * 0.75 - Math.PI / 2;
		const l = rng.range(9, 26);
		const v = 50 + k * 120 + rng.next() * 60;
		g.strokeStyle = `rgb(${v},${v},${v})`;
		g.lineWidth = rng.range(1.1, 2.6);
		const bend = rng.gauss() * 5;
		for (const ox of [-size, 0, size]) {
			for (const oy of [-size, 0, size]) {
				const px = x + ox;
				const py = y + oy;
				if (px < -30 || py < -30 || px > size + 30 || py > size + 30) continue;
				g.beginPath();
				g.moveTo(px, py);
				g.quadraticCurveTo(
					px + Math.cos(a) * l * 0.5 + bend,
					py + Math.sin(a) * l * 0.5,
					px + Math.cos(a) * l,
					py + Math.sin(a) * l,
				);
				g.stroke();
			}
		}
	}
	return { shade: canvasTexture(c, false, true), normal: canvasTexture(normalFromHeight(c, 2.4), false, true) };
}

/** Rolled clay: colour and height for the 22-yard strip. Canvas covers 3.66 m by 24 m. */
export const PITCH_W = 3.66;
export const PITCH_L = 24;
export function pitchTextures(tone: "marine" | "shalimar") {
	const W = 1024;
	const H = 4096;
	const rng = new Rng(tone === "marine" ? 21 : 34);
	const [c, g] = canvas(W, H);
	const [hc, hg] = canvas(W, H);
	const px = (x: number) => (x / PITCH_W + 0.5) * W;
	const pz = (z: number) => (z / PITCH_L + 0.5) * H;
	const base = tone === "marine" ? [186, 160, 118] : [196, 158, 112];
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
	const grass = tone === "marine" ? 26000 : 7000;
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
	const cracks = tone === "marine" ? 70 : 260;
	for (let i = 0; i < cracks; i++) {
		let x = rng.next() * W;
		let y = rng.next() * H;
		let a = rng.next() * Math.PI * 2;
		const alpha = rng.range(0.2, tone === "marine" ? 0.34 : 0.55);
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
	["EDEN T20", "#07130d", "#ffffff"],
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
