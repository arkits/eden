/**
 * The pictures on the main menu: one simple shape drawn again and again as it moves, like a photograph taken under a
 * strobe light. They cool from red through gold to green. Each step has its place in the order as `--i` and how solid it
 * is as `--o`, so that the style sheet can play them.
 */

import { h } from "./dom.ts";

type Tint = (t: number) => string;
const n = (v: number) => +v.toFixed(1);
const each = (count: number, draw: (i: number, t: number) => string) =>
	Array.from({ length: count }, (_, i) => draw(i, i / (count - 1))).join("");

/** Colours part of the way along a row of them. */
function ramp(...colours: string[]): Tint {
	const rgb = colours.map((c) => [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16)));
	return (t) => {
		const at = Math.min(rgb.length - 2, Math.floor(t * (rgb.length - 1)));
		const [a, b] = [rgb[at], rgb[at + 1]] as [number[], number[]];
		const by = t * (rgb.length - 1) - at;
		return `rgb(${a.map((v, i) => Math.round(v + ((b[i] as number) - v) * by)).join(" ")})`;
	};
}
const GREEN = "#2a8a62";
const GOLD = "#ffb42e";
const RED = "#ff4d3d";
const IVORY = "#f4f1e6";
const heat = ramp(GREEN, GOLD, RED);

const step = (opacity: number, i: number) => `style="--i:${i};--o:${n(opacity * 10) / 10};opacity:var(--o)"`;
const line = (colour: string, width: number, opacity: number, i: number) =>
	`fill="none" stroke="${colour}" stroke-width="${width}" ${step(opacity, i)}`;
const ring = (x: number, y: number, rx: number, ry: number, how: string) =>
	`<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" ${how}/>`;
const dot = (x: number, y: number, r: number, fill: string, i = 0) =>
	`<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" style="--i:${i}"/>`;
const svg = (box: string, body: string) => `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`;

/** How wide the cup is at each height, from the lip to the foot. */
const CUP = [
	[0, 118],
	[0.1, 122],
	[0.2, 122],
	[0.3, 116],
	[0.4, 102],
	[0.5, 78],
	[0.58, 44],
	[0.65, 18],
	[0.75, 14],
	[0.85, 18],
	[0.93, 44],
	[1, 84],
] as const;
function cupAt(v: number) {
	const i = Math.max(
		1,
		CUP.findIndex(([at]) => at >= v),
	);
	const [a, b] = [CUP[i - 1], CUP[i]] as [readonly [number, number], readonly [number, number]];
	const t = (v - a[0]) / (b[0] - a[0]);
	return a[1] + (b[1] - a[1]) * t * t * (3 - 2 * t);
}

const DRAWINGS = {
	/** A bat through its swing, and the ball leaving it. */
	match: () =>
		svg(
			"60 18 710 610",
			each(
				34,
				(i, t) =>
					`<g transform="translate(470 330) rotate(${n(-150 + t * 205)})" fill="${heat(t)}" fill-opacity="${n(0.2 + 0.6 * t) / 10}" stroke="${heat(t)}" stroke-width="2.6" ${step(0.35 + 0.65 * t, i)}><rect x="-27" y="70" width="54" height="225" rx="9"/><path d="M-9 -20V50L-27 74M9 -20V50L27 74"/></g>`,
			) +
				each(12, (i, t) => {
					const r = 34 - 10 * t;
					return ring(300 - 210 * t, 225 - 190 * t + 60 * t * t, r, r, line(IVORY, 2.6, 1 - 0.8 * t, 34 + i));
				}) +
				dot(300, 225, 34, IVORY, 33),
		),
	/** Nothing but the rings a potter would turn it in. */
	cup: () => {
		const shine = ramp(RED, GOLD, "#ffe2a0", GREEN);
		const cool = ramp(GOLD, GREEN);
		return svg(
			"225 55 350 440",
			each(46, (i, t) =>
				ring(400, 140 + t * 330, cupAt(t), cupAt(t) * 0.24, line(shine(t), 2.6, 0.95 - 0.25 * t, 46 - i)),
			) +
				[-1, 1]
					.map((side) =>
						each(8, (i, t) =>
							ring(400 + side * (128 + t * 14), 220, 34 + i * 3, 58 + i * 4, line(cool(t), 2.2, 0.9 - 0.7 * t, 40 + i)),
						),
					)
					.join("") +
				each(7, (i, t) => ring(400, 122 - i * 7, 38 - i * 2, 38 - i * 2, line(IVORY, 2.4, 0.9 - 0.8 * t, 46 + i))),
		);
	},
	/** The ball that has to be survived. */
	scenarios: () => {
		const path = (t: number): [number, number] => {
			const down = 0.62;
			return [
				90 + t * 560,
				t < down ? 60 + 330 * (t / down) ** 2 : 390 - 150 * Math.sin((Math.PI * 0.62 * (t - down)) / (1 - down)),
			];
		};
		const fade = ramp(IVORY, GREEN);
		return svg(
			"50 20 760 410",
			each(30, (i, t) => {
				const [x, y] = path(t);
				return ring(x, y, 30, 30, line(heat(t), 2.8, 0.25 + 0.75 * t, i));
			}) +
				dot(...path(1), 30, RED, 30) +
				[0, 1, 2]
					.map((stump) =>
						each(
							7,
							(i, t) =>
								`<rect x="-6" y="-190" width="12" height="190" rx="5" transform="translate(${660 + stump * 30} 400) rotate(${i * (stump * 5 + 3)})" ${line(fade(t), 2.6, 1 - 0.8 * t, 30 + i * 2)}/>`,
						),
					)
					.join(""),
		);
	},
	/** The net as the ball goes into it. */
	nets: () => {
		const warm = ramp("#1c4a36", GREEN, GOLD, RED);
		let dots = "";
		for (let row = 0; row < 21; row++)
			for (let column = 0; column < 33; column++) {
				const x = (column - 16) * 20 + (row % 2) * 10;
				const y = (row - 10) * 20;
				const away = Math.hypot(x, y);
				const push = Math.exp(-((away / 130) ** 2));
				dots += dot(
					x * (1 + push * 0.35),
					y * (1 + push * 0.35),
					1.8 + 6.4 * push,
					warm(Math.max(0, 1 - away / 370)),
					n(away / 9),
				);
			}
		return svg("-335 -205 680 410", dots);
	},
	/** The timing ring as it grows, with the one to hit in gold. */
	tutorial: () => {
		const cool = ramp(RED, GOLD, GREEN);
		return svg(
			"300 -65 520 500",
			each(26, (i, t) => {
				const r = 14 + i * 9.4;
				return ring(330 + t * 230, 300 - t * 118, r, r, line(cool(t), i === 13 ? 11 : 2.8, 1 - 0.6 * t, i));
			}) + dot(330, 300, 14, IVORY),
		);
	},
	/** A shutter closing. */
	photo: () =>
		svg(
			"-305 -305 610 610",
			each(
				30,
				(i, t) =>
					`<path d="M0 -100L86.6 -50V50L0 100L-86.6 50V-50Z" vector-effect="non-scaling-stroke" transform="rotate(${n(i * 5.2)}) scale(${(3 * 0.915 ** i).toFixed(3)})" ${line(heat(t), 2, 0.45 + 0.55 * t, i)}/>`,
			) + dot(0, 0, 14, IVORY, 30),
		),
} satisfies Record<string, () => string>;
export type Drawing = keyof typeof DRAWINGS;
export const drawing = (id: Drawing) => DRAWINGS[id]();

/** A drawing in a box of its own, for the style sheet to place. */
export function art(picture: string) {
	const e = h("i", { class: "art", "aria-hidden": "true" });
	e.innerHTML = picture;
	return e;
}

/** The ground turning around its pitch, from the colour of one side to that of the other. */
export function turning(first: string, second: string, pitch = true) {
	const between = ramp(first, IVORY, second);
	return svg(
		"-305 -305 610 610",
		each(30, (i, t) => `<ellipse rx="300" ry="120" transform="rotate(${i * 6})" ${line(between(t), 2.4, 0.75, i)}/>`) +
			(pitch ? `<rect x="-15" y="-52" width="30" height="104" fill="${IVORY}"/>` : ""),
	);
}
