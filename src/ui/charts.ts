import type { Player } from "../data/teams.ts";
import { TEAMS } from "../data/teams.ts";
import {
	type Analytics,
	BANDS,
	type BallTelemetry,
	type OverTally,
	overs,
	PITCH_KINDS,
	type PitchKind,
	pitchKind,
	RUN_KINDS,
	type RunKind,
	runKind,
	type Spot,
	wheel,
} from "../sim/analytics.ts";
import { CIRCLE_R, ROPE_X, ROPE_Z, ropeRatio, STUMPS_HALF_WIDTH, STUMPS_HEIGHT, STUMPS_Z } from "../sim/ballistics.ts";
import { ALLEY, LANE } from "../sim/boundary.ts";
import type { Innings, Match } from "../sim/rules.ts";
import { h } from "./dom.ts";

export type ChartView = "wagon" | "pitch" | "worm";
export const CHART_VIEWS: readonly [ChartView, string][] = [
	["wagon", "Wagon wheel"],
	["pitch", "Pitch map"],
	["worm", "Run charts"],
];

// The colours are classes in style.css. Fours, sixes and wickets have the ones they wear on the score bug.

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const n2 = (n: number) => String(Math.round(n * 100) / 100);
const svg = (box: string, label: string, cls: string, body: string) =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" class="chart ${cls}" role="img" aria-label="${esc(label)}">${body}</svg>`;
/** Put a chart drawn as text on the page. */
export function draw(markup: string): Element {
	const t = document.createElement("template");
	t.innerHTML = markup;
	return t.content.firstElementChild as Element;
}
const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const ballName = (b: BallTelemetry) => `${b.over}.${b.ball}`;

// ---------------------------------------------------------------- wagon wheel

/** A six is drawn on into the crowd, but stays in the picture. */
const BEYOND = 1.17;
const inPicture = (p: Spot, alley: boolean): Spot => {
	const k =
		BEYOND / Math.sqrt(Math.max(alley ? Math.max((p.x / LANE.x) ** 2, ALLEY.ratio(p)) : ropeRatio(p), BEYOND ** 2));
	return { x: p.x * k, z: p.z * k };
};

/**
 * The ground from above in metres, the way the main camera sees it: the striker at the top, and the off side of a
 * right-hander on the left.
 */
export function wagonWheel(balls: readonly BallTelemetry[], label = "Wagon wheel", alley = false): string {
	const zoom = alley ? 3.5 : 1;
	const X = (p: Spot) => n2(-p.x * zoom);
	const Y = (p: Spot) => n2(-p.z * zoom);
	const rays = balls
		.flatMap((b) => {
			const kind = runKind(b);
			return kind && b.stroke ? [{ b, kind, s: b.stroke }] : [];
		})
		// The big hits go on top.
		.sort((a, b) => a.kind - b.kind)
		.map(({ b, kind, s }) => {
			const to = inPicture(kind === 6 && !alley ? s.landing : s.end, alley);
			const far = kind === 6 ? `, ${Math.round(s.carry)} m` : "";
			let from = s.contact;
			const path = [...(s.walls ?? []), to]
				.map((p) => {
					const line = `<line x1="${X(from)}" y1="${Y(from)}" x2="${X(p)}" y2="${Y(p)}"/>`;
					from = p;
					return line;
				})
				.join("");
			return `<g class="r${kind}"><title>${ballName(b)}: ${plural(b.bat, "run")}${far}</title>${path}<circle cx="${X(to)}" cy="${Y(to)}" r="${kind >= 4 ? 1.7 : 1.2}"/></g>`;
		});
	if (alley)
		return svg(
			"-82 -86 164 172",
			label,
			"wheel",
			`<g transform="scale(${zoom})"><rect class="turf" x="-${LANE.x}" y="-${LANE.z}" width="${LANE.x * 2}" height="${LANE.z * 2}"/><rect class="strip-turf" x="-1.8" y="-${STUMPS_Z + 1}" width="3.6" height="${STUMPS_Z * 2 + 2}"/></g>${rays.join("")}`,
		);
	const ring = `M${-CIRCLE_R} ${-STUMPS_Z}a${CIRCLE_R} ${CIRCLE_R} 0 0 1 ${CIRCLE_R * 2} 0v${STUMPS_Z * 2}a${CIRCLE_R} ${CIRCLE_R} 0 0 1 ${-CIRCLE_R * 2} 0z`;
	return svg(
		"-82 -86 164 172",
		label,
		"wheel",
		`<ellipse class="turf" rx="${ROPE_X}" ry="${ROPE_Z}"/><path class="ring" d="${ring}"/>` +
			`<rect class="strip-turf" x="-1.8" y="${-STUMPS_Z - 1}" width="3.6" height="${STUMPS_Z * 2 + 2}"/>${rays.join("")}`,
	);
}

// ---------------------------------------------------------------- pitch map

const KIND_NAME: Record<PitchKind, string> = {
	dot: "Dot balls",
	runs: "Runs",
	boundary: "Boundaries",
	wicket: "Wickets",
};
const KIND_ONE: Record<PitchKind, string> = { dot: "dot ball", runs: "runs", boundary: "boundary", wicket: "wicket" };

/** A wicket has a cross in it, so that it does not depend on colour. */
function mark(b: BallTelemetry, x: number, y: number, r: number): string {
	const kind = pitchKind(b);
	const size = kind === "wicket" ? r * 1.4 : r;
	const c = size * 0.42;
	const speed = b.kmh ? `, ${b.kmh} km/h` : "";
	const cross =
		kind === "wicket"
			? `<path d="M${n2(x - c)} ${n2(y - c)}l${n2(c * 2)} ${n2(c * 2)}m0 ${n2(-c * 2)}l${n2(-c * 2)} ${n2(c * 2)}"/>`
			: "";
	return `<g class="k-${kind}"><title>${ballName(b)}: ${KIND_ONE[kind]}${speed}</title><circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(size)}"/>${cross}</g>`;
}
/** Wickets last, so that nothing hides them. */
const inOrder = (balls: readonly BallTelemetry[]) =>
	[...balls].sort((a, b) => PITCH_KINDS.indexOf(pitchKind(a)) - PITCH_KINDS.indexOf(pitchKind(b)));

const within = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where each ball landed, with the striker's stumps at the top. The pitch is drawn wider than it is, to part the balls. */
export function pitchMap(balls: readonly BallTelemetry[], label = "Pitch map"): string {
	const [W, H] = [220, 400];
	const top = STUMPS_Z + 0.5;
	const bottom = BANDS[3].from;
	const Y = (z: number) => ((top - z) / (top - bottom)) * H;
	const X = (x: number) => W / 2 - x * 62;
	const half = 1.525;
	const bands = BANDS.map((b, i) => {
		const y = Y(b.to);
		return `<rect class="band b${i}" x="${n2(X(half))}" y="${n2(y)}" width="${n2(half * 2 * 62)}" height="${n2(Y(b.from) - y)}"/><text class="band-name" x="${W + 8}" y="${n2((y + Y(b.from)) / 2 + 5)}">${b.name}</text>`;
	});
	const crease = `<path class="crease" d="M${n2(X(1.32))} ${n2(Y(STUMPS_Z - 1.22))}H${n2(X(-1.32))}M${n2(X(1.32))} ${n2(Y(STUMPS_Z))}H${n2(X(-1.32))}"/>`;
	const stumps = [-1, 0, 1]
		.map((k) => `<circle class="stump" cx="${n2(X(k * STUMPS_HALF_WIDTH))}" cy="${n2(Y(STUMPS_Z))}" r="2.6"/>`)
		.join("");
	const marks = inOrder(balls).flatMap((b) =>
		b.bounce ? [mark(b, within(X(b.bounce.x), 6, W - 6), within(Y(b.bounce.z), 6, H - 6), 5)] : [],
	);
	return svg(
		`0 0 ${W + 60} ${H}`,
		label,
		"pitch",
		`<rect class="turf" width="${W}" height="${H}"/>${bands.join("")}${crease}${stumps}${marks.join("")}`,
	);
}

/** Where each ball went past the stumps, seen from the bowler's end. */
export function beehive(balls: readonly BallTelemetry[], label = "Beehive"): string {
	const [W, H] = [300, 260];
	const S = 100;
	const ground = H - 14;
	const X = (x: number) => W / 2 - x * S;
	const w = STUMPS_HALF_WIDTH;
	const stumps = [-1, 0, 1]
		.map(
			(k) =>
				`<rect class="stump" x="${n2(X(k * w) - 2)}" y="${n2(ground - STUMPS_HEIGHT * S)}" width="4" height="${n2(STUMPS_HEIGHT * S)}" rx="1"/>`,
		)
		.join("");
	const marks = inOrder(balls).flatMap((b) =>
		b.line ? [mark(b, within(X(b.line.x), 6, W - 6), within(ground - b.line.y * S, 6, ground), 5)] : [],
	);
	return svg(
		`0 0 ${W} ${H}`,
		label,
		"hive",
		`<rect class="turf" width="${W}" height="${H}"/><path class="axis" d="M0 ${ground}H${W}"/>${stumps}${marks.join("")}`,
	);
}

// ---------------------------------------------------------------- run charts

/** One side's innings on the run charts. */
export interface Side {
	name: string;
	overs: OverTally[];
}
/** Steps of a round number that split `max` into about four. */
export function ticks(max: number): number[] {
	const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => max / s <= 5) ?? 500;
	return Array.from({ length: Math.max(1, Math.ceil(max / step)) + 1 }, (_, i) => i * step);
}

const PLOT = { w: 640, h: 168, left: 34, right: 60, top: 16, bottom: 24 };
/** Grid and labels shared by both charts. `x` is the middle of an over's column on one, and its end on the other. */
function frame(max: number, maxOvers: number, x: (over: number) => number) {
	const { w, h: H, left, right, top, bottom } = PLOT;
	const steps = ticks(max);
	const high = steps.at(-1) as number;
	const Y = (v: number) => H - bottom - (v / high) * (H - top - bottom);
	const every = [1, 2, 5, 10].find((s) => maxOvers / s <= 12) ?? 10;
	const grid = steps
		.map(
			(v) =>
				`<path class="${v ? "grid" : "axis"}" d="M${left} ${n2(Y(v))}H${w - right}"/><text x="${left - 6}" y="${n2(Y(v) + 4)}" text-anchor="end">${v}</text>`,
		)
		.join("");
	const names = Array.from({ length: maxOvers }, (_, i) => i + 1)
		.filter((o) => o === 1 || o % every === 0)
		.map((o) => `<text x="${n2(x(o))}" y="${H - 7}" text-anchor="middle">${o}</text>`)
		.join("");
	return { Y, back: grid + names };
}
const overTitle = (s: Side, o: OverTally) =>
	esc(
		`${s.name}, over ${o.over}: ${plural(o.runs, "run")}${o.wickets ? `, ${plural(o.wickets, "wicket")}` : ""}, ${o.total} in all`,
	);

/** Runs in each over, side by side, with a dot above the bar for every wicket. */
export function manhattan(sides: readonly Side[], maxOvers: number, label = "Runs in each over"): string {
	const { w, left, right } = PLOT;
	const slot = (w - left - right) / maxOvers;
	const wide = Math.min(24, (slot * 0.8) / sides.length);
	const mid = (over: number) => left + (over - 0.5) * slot;
	const max = Math.max(6, ...sides.flatMap((s) => s.overs.map((o) => o.runs + o.wickets * 1.5)));
	const { Y, back } = frame(max, maxOvers, mid);
	const bars = sides.map((s, k) => {
		const body = s.overs.map((o) => {
			const x = mid(o.over) + (k - sides.length / 2) * wide;
			const [y, base] = [Y(o.runs), Y(0)];
			const bw = Math.max(1, wide - Math.min(2, wide * 0.25));
			const r = Math.min(4, bw / 2, base - y);
			const bar = o.runs
				? `<path d="M${n2(x)} ${n2(base)}V${n2(y + r)}q0 ${n2(-r)} ${n2(r)} ${n2(-r)}h${n2(bw - 2 * r)}q${n2(r)} 0 ${n2(r)} ${n2(r)}V${n2(base)}z"/>`
				: "";
			const dot = Math.min(4, Math.max(2, bw / 2));
			const out = Array.from(
				{ length: o.wickets },
				(_, i) =>
					`<circle class="out" cx="${n2(x + bw / 2)}" cy="${n2(y - dot - 3 - i * (dot * 2 + 1))}" r="${n2(dot)}"/>`,
			).join("");
			return `<g><title>${overTitle(s, o)}</title>${bar}${out}</g>`;
		});
		return `<g class="s${k}">${body.join("")}</g>`;
	});
	return svg(`0 0 ${w} ${PLOT.h}`, label, "manhattan", back + bars.join(""));
}

/** Runs so far at every stage of both innings, with a dot where a wicket fell. */
export function worm(sides: readonly Side[], maxOvers: number, label = "Runs as they mounted up"): string {
	const { w, left, right, top, h: H, bottom } = PLOT;
	const X = (over: number) => left + (over / maxOvers) * (w - left - right);
	const max = Math.max(10, ...sides.map((s) => s.overs.at(-1)?.total ?? 0));
	const { Y, back } = frame(max, maxOvers, X);
	/** An unfinished over only gets part of the way across. */
	const at = (o: OverTally) => X(o.over - 1 + Math.min(1, o.balls / 6));
	const lines = sides.map((s, k) => {
		if (!s.overs.length) return "";
		const points = s.overs.map((o) => `L${n2(at(o))} ${n2(Y(o.total))}`).join("");
		const dots = s.overs
			.map(
				(o) =>
					`<g><title>${overTitle(s, o)}</title><circle class="hit" cx="${n2(at(o))}" cy="${n2(Y(o.total))}" r="9"/>${o.wickets ? `<circle class="out" cx="${n2(at(o))}" cy="${n2(Y(o.total))}" r="4"/>` : ""}</g>`,
			)
			.join("");
		return `<g class="s${k}"><path class="line" d="M${n2(X(0))} ${n2(Y(0))}${points}"/>${dots}</g>`;
	});
	// Each line is named at its end. Two that finish close together are moved apart, inside the plot.
	const ends = sides
		.flatMap((s) => {
			const o = s.overs.at(-1);
			return o ? [{ s, x: at(o), y: Y(o.total), total: o.total }] : [];
		})
		.sort((a, b) => a.y - b.y);
	const [a, b] = ends;
	if (a && b && b.y - a.y < 15 && Math.abs(a.x - b.x) < 60) {
		const middle = within((a.y + b.y) / 2, top + 8, H - bottom - 8);
		a.y = middle - 7.5;
		b.y = middle + 7.5;
	}
	const names = ends
		.map((e) => `<text class="end" x="${n2(e.x + 9)}" y="${n2(e.y + 4)}">${esc(e.s.name)} ${e.total}</text>`)
		.join("");
	return svg(`0 0 ${w} ${H}`, label, "worm", back + lines.join("") + names);
}

// ---------------------------------------------------------------- panels

const legend = (rows: { cls: string; name: string; value?: string | number }[]) =>
	h(
		"ul",
		{ class: "key" },
		...rows.map((r) =>
			h("li", null, h("i", { class: r.cls }), h("span", null, r.name), r.value !== undefined && h("b", null, r.value)),
		),
	);
const RUN_NAME: Record<RunKind, string> = { 1: "Ones", 2: "Twos", 3: "Threes", 4: "Fours", 6: "Sixes" };

/** The wheel with its key: used in the scorecard and on the card for a fifty. */
export function wagonPanel(balls: readonly BallTelemetry[], label: string, alley = false): HTMLElement[] {
	const w = wheel(balls);
	const sides = w.off + w.leg;
	return [
		h("figure", null, draw(wagonWheel(balls, `${label}: ${plural(w.runs, "run")} off the bat`, alley))),
		h(
			"div",
			{ class: "side-note" },
			legend(RUN_KINDS.map((k) => ({ cls: `r${k}`, name: RUN_NAME[k], value: w.count[k] }))),
			sides > 0 &&
				h(
					"p",
					null,
					h("span", null, "Off side ", h("b", null, `${Math.round((w.off / sides) * 100)}%`)),
					h("span", null, "Leg side ", h("b", null, `${100 - Math.round((w.off / sides) * 100)}%`)),
				),
		),
	];
}

/** One button for everybody, then one each. */
function chooser(
	all: string,
	people: { player: Player; note: string }[],
	chosen: string | undefined,
	pick: (id?: string) => void,
) {
	const button = (id: string | undefined, name: string, note?: string) =>
		h(
			"button",
			{ type: "button", "aria-pressed": String(id === chosen), onclick: () => pick(id) },
			name,
			note !== undefined && h("small", null, note),
		);
	return h(
		"div",
		{ class: "opts who" },
		button(undefined, all),
		...people.map((p) => button(p.player.id, p.player.short, p.note)),
	);
}

/** One of the views in the scorecard, for the innings `k` of the match. */
export function chartView(view: ChartView, a: Analytics, m: Match, k: number, alley = false): HTMLElement {
	const i = m.innings[k] as Innings;
	const body = h("div", { class: "body charts" });
	if (view === "worm") {
		// A super over is only compared with the other one.
		const first = k - (k % 2);
		const pair = m.innings.slice(first, first + 2);
		const sides = pair.map((x, n): Side => ({ name: TEAMS[x.batting].code, overs: overs(a.of(first + n)) }));
		body.append(
			legend([...sides.map((s, n) => ({ cls: `s${n}`, name: s.name })), { cls: "out", name: "Wicket" }]),
			h("figure", null, h("figcaption", null, "Runs in each over"), draw(manhattan(sides, i.maxOvers))),
			h("figure", null, h("figcaption", null, "Total after each over"), draw(worm(sides, i.maxOvers))),
		);
		return body;
	}
	const show = (id?: string) => {
		if (view === "wagon") {
			const balls = a.of(k, { batter: id });
			const batters = i.batters.filter((b) => b.balls > 0);
			const who = batters.find((b) => b.player.id === id)?.player.name ?? TEAMS[i.batting].name;
			body.replaceChildren(
				chooser(
					"Everyone",
					batters.map((b) => ({ player: b.player, note: `${b.runs} (${b.balls})` })),
					id,
					pick,
				),
				h("div", { class: "split" }, ...wagonPanel(balls, who, alley)),
			);
		} else {
			const balls = a.of(k, { bowler: id });
			const bowlers = [...i.bowlers.values()];
			const who = bowlers.find((b) => b.player.id === id)?.player.name ?? TEAMS[i.bowling].name;
			const count = (kind: PitchKind) => balls.filter((b) => pitchKind(b) === kind).length;
			body.replaceChildren(
				chooser(
					"Everyone",
					bowlers.map((b) => ({ player: b.player, note: `${b.wickets}/${b.runs}` })),
					id,
					pick,
				),
				h(
					"div",
					{ class: "split" },
					h("figure", null, h("figcaption", null, "Where it pitched"), draw(pitchMap(balls, `Pitch map: ${who}`))),
					h(
						"div",
						{ class: "side-note" },
						h("figure", null, h("figcaption", null, "At the stumps"), draw(beehive(balls, `Beehive: ${who}`))),
						legend(PITCH_KINDS.map((x) => ({ cls: `k-${x}`, name: KIND_NAME[x], value: count(x) }))),
					),
				),
			);
		}
	};
	const pick = (id?: string) => {
		show(id);
		body.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
	};
	show();
	return body;
}
