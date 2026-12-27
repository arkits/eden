import type { MenuMove } from "../game/input.ts";
import { CIRCLE_R, CREASE_Z, ROPE_X, ROPE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { LANE } from "../sim/boundary.ts";
import {
	type FieldCheck,
	type FieldPreset,
	type FieldRule,
	onGrass,
	outsideCircle,
	type Position,
	PRESETS,
	placeName,
} from "../sim/field.ts";
import { h } from "./dom.ts";
import { key, padBar } from "./prompts.ts";

export interface FieldEdit {
	alley?: boolean;
	/** The field as it stands, and the plan it came from unless it was set by hand. */
	spots: Position[];
	preset?: FieldPreset;
	/** Who stands where, in the same order. */
	names: string[];
	keeper: { x: number; z: number };
	/** The striker's: +1 when their off side is +X. */
	side: 1 | -1;
	plan(p: FieldPreset): Position[];
	check(spots: Position[]): FieldCheck;
	/** Called on every change, lawful or not, so that the ground can follow. `chosen` is who is being moved. */
	change(spots: Position[], chosen: number): void;
	/** Called once, with a lawful field, or nothing if the captain thought better of it. */
	done(field?: { spots: Position[]; preset?: FieldPreset }): void;
}

/** Metres shown each way from the middle, with room for a dot on the rope. */
const VIEW = { x: ROPE_X + 5, z: ROPE_Z + 5 };
/** Metres a fielder moves for each press of a key. */
const STEP = 1.5;
const RULES: Record<FieldRule, string> = {
	outside: "Outside the circle",
	leg: "Leg side",
	behindSquareLeg: "Behind square leg",
};
/** The way the pictures are seen from behind the bowler: the batter at the top, +X on the left. */
const MOVES: Partial<Record<MenuMove, [x: number, z: number]>> = {
	up: [0, STEP],
	down: [0, -STEP],
	left: [STEP, 0],
	right: [-STEP, 0],
};

const ground = (side: 1 | -1, alley = false) => {
	if (alley) {
		const left = side > 0 ? 0 : -LANE.x;
		return `<svg viewBox="-8 -22 16 44" preserveAspectRatio="none" aria-hidden="true">
        <rect class="rope" style="stroke-width:0.13" x="-${LANE.x}" y="-${LANE.z}" width="${LANE.x * 2}" height="${LANE.z * 2}"/>
        <rect class="leg" x="${left}" y="-${LANE.z}" width="${LANE.x}" height="${LANE.z * 2}"/>
        <rect class="behindSquareLeg" x="${left}" y="-${LANE.z}" width="${LANE.x}" height="${LANE.z - CREASE_Z}"/>
        <rect class="pitch" x="-1.6" y="-${STUMPS_Z}" width="3.2" height="${2 * STUMPS_Z}"/></svg>`;
	}
	const [r, s] = [CIRCLE_R, STUMPS_Z];
	const leg = side > 0 ? 0 : -VIEW.x;
	return `<svg viewBox="${-VIEW.x} ${-VIEW.z} ${VIEW.x * 2} ${VIEW.z * 2}" aria-hidden="true">
<defs><clipPath id="rope"><ellipse rx="${ROPE_X}" ry="${ROPE_Z}"/></clipPath></defs>
<ellipse class="rope" rx="${ROPE_X}" ry="${ROPE_Z}"/>
<g clip-path="url(#rope)">
<rect class="leg" x="${leg}" y="${-VIEW.z}" width="${VIEW.x}" height="${VIEW.z * 2}"/>
<rect class="behindSquareLeg" x="${leg}" y="${-VIEW.z}" width="${VIEW.x}" height="${VIEW.z - CREASE_Z}"/>
</g>
<path class="outside" d="M${-r} ${-s}A${r} ${r} 0 0 1 ${r} ${-s}V${s}A${r} ${r} 0 0 1 ${-r} ${s}Z"/>
<rect class="pitch" x="-1.6" y="${-s}" width="3.2" height="${s * 2}"/>
</svg>`;
};

/** A plan view of the ground with every fielder on it, to drag about or to pick up with the keys. */
export class FieldEditor {
	readonly el: HTMLElement;
	private readonly o: FieldEdit;
	private spots: Position[];
	private preset?: FieldPreset;
	private chosen = 0;
	private closed = false;
	private readonly view: typeof VIEW;
	private readonly oval: HTMLElement;
	private readonly dots: HTMLButtonElement[];
	private readonly plans: HTMLButtonElement[];
	private readonly counts = h("div", { class: "rules" });
	private readonly who = h("p", { class: "who" });
	private readonly says = h("p", { class: "says", role: "status" });
	private readonly ok: HTMLButtonElement;

	constructor(o: FieldEdit) {
		this.o = o;
		this.view = o.alley ? { x: 8, z: 22 } : VIEW;
		this.spots = o.spots.map((p) => ({ ...p }));
		this.preset = o.preset;
		this.dots = this.spots.map((_, i) => this.dot(i));
		this.oval = h("div", { class: o.alley ? "oval alley" : "oval" });
		this.oval.innerHTML = ground(o.side, o.alley);
		const label = (text: string, on: number) =>
			h("small", { class: "half", style: { left: on > 0 ? "2%" : "auto", right: on > 0 ? "auto" : "2%" } }, text);
		this.oval.append(label("Off", o.side), label("Leg", -o.side), this.mark(o.keeper), ...this.dots);
		this.oval.addEventListener("pointerdown", (e) => {
			const i = this.dots.indexOf((e.target as HTMLElement).closest("button") as HTMLButtonElement);
			e.preventDefault();
			this.choose(i < 0 ? this.chosen : i);
			this.dots[this.chosen]?.focus({ preventScroll: true });
			this.oval.setPointerCapture(e.pointerId);
			// On empty grass: whoever is chosen goes there.
			if (i < 0) this.drag(e);
		});
		this.oval.addEventListener("pointermove", (e) => this.oval.hasPointerCapture(e.pointerId) && this.drag(e));
		this.plans = PRESETS.map((p) =>
			h(
				"button",
				{
					type: "button",
					title: o.alley
						? o
								.plan(p.id)
								.map((p) => p.name)
								.join(", ")
						: p.note,
					onclick: () => this.plan(p.id),
				},
				p.label,
			),
		);
		this.ok = h("button", { type: "button", class: "btn", onclick: () => this.done() }, "Set field ", key("back"));
		this.el = h(
			"div",
			{ class: "panel side field-editor", role: "dialog", "aria-modal": "true", "aria-label": "Set the field" },
			h(
				"div",
				{ class: "card narrow" },
				h("header", null, h("h2", null, "Set the field"), this.who),
				h(
					"div",
					{ class: "body" },
					this.oval,
					h(
						"div",
						{ class: "side-by" },
						h("div", { class: "opts plans" }, ...this.plans),
						this.counts,
						this.says,
						h(
							"div",
							{ class: "btns" },
							this.ok,
							h(
								"button",
								{ type: "button", class: "btn quiet", "data-back": "", onclick: () => this.finish() },
								"Cancel",
							),
						),
					),
				),
				padBar("Cancel"),
			),
		);
		this.draw();
	}

	focus() {
		(this.plans.find((b) => b.getAttribute("aria-pressed") === "true") ?? this.dots[0])?.focus({ preventScroll: true });
	}
	/** Keep the field, if the laws allow it. */
	done() {
		if (this.o.check(this.spots).ok) this.finish({ spots: this.spots, preset: this.preset });
	}
	/** Go on to the next plan. */
	next() {
		const at = PRESETS.findIndex((p) => p.id === this.preset);
		this.plan((PRESETS[(at + 1) % PRESETS.length] as (typeof PRESETS)[number]).id);
	}

	private finish(field?: { spots: Position[]; preset?: FieldPreset }) {
		if (this.closed) return;
		this.closed = true;
		if (!field) this.o.change(this.o.spots, this.chosen);
		this.o.done(field);
	}
	private plan(p: FieldPreset) {
		this.preset = p;
		this.spots = this.o.plan(p);
		this.draw();
	}
	private choose(i: number) {
		if (i !== this.chosen) this.dots[this.chosen]?.classList.remove("held");
		this.chosen = i;
		this.draw();
	}
	/** Put the chosen fielder on the nearest grass to this point. */
	private move(x: number, z: number) {
		const at = onGrass({ x, z }, this.o.alley);
		this.spots[this.chosen] = { ...at, name: placeName(at, this.o.side, this.o.alley) };
		this.preset = undefined;
		this.draw();
	}
	private drag(e: PointerEvent) {
		const r = this.oval.getBoundingClientRect();
		const across = (e.clientX - r.left) / r.width;
		const down = (e.clientY - r.top) / r.height;
		this.move((1 - 2 * across) * this.view.x, (1 - 2 * down) * this.view.z);
	}

	private at(p: { x: number; z: number }) {
		return { left: `${50 - (50 * p.x) / this.view.x}%`, top: `${50 - (50 * p.z) / this.view.z}%` };
	}
	private mark(p: { x: number; z: number }) {
		return h("i", { class: "keeper", style: this.at(p) });
	}
	private dot(i: number) {
		const b = h("button", { type: "button", class: "dot" }, h("span"));
		b.addEventListener("focus", () => this.choose(i));
		b.addEventListener("click", (e) => {
			// A real pointer has moved them already. Keys and controllers pick them up, then put them down.
			if (e.detail === 0) b.classList.toggle("held");
			this.draw();
		});
		b.addEventListener("step", (e) => {
			const by = MOVES[(e as CustomEvent<MenuMove>).detail];
			const p = this.spots[i];
			if (!by || !p || !b.classList.contains("held")) return;
			e.preventDefault();
			const step = this.o.alley ? 1 / 3 : 1;
			this.move(p.x + by[0] * step, p.z + by[1] * step);
		});
		return b;
	}

	private draw() {
		const { side, names, check } = this.o;
		this.o.change(this.spots, this.chosen);
		const { ok, counts, problems } = check(this.spots);
		const broken = new Set(problems.map((p) => p.rule));
		const wrong = (p: Position) =>
			(broken.has("outside") && outsideCircle(p)) ||
			(broken.has("leg") && p.x * side < 0) ||
			(broken.has("behindSquareLeg") && p.x * side < 0 && p.z > CREASE_Z);
		this.spots.forEach((p, i) => {
			const b = this.dots[i] as HTMLButtonElement;
			Object.assign(b.style, this.at(p));
			b.classList.toggle("on", i === this.chosen);
			b.classList.toggle("wrong", wrong(p));
			b.setAttribute("aria-pressed", String(b.classList.contains("held")));
			b.setAttribute("aria-label", `${p.name}, ${names[i] ?? ""}`);
			(b.firstElementChild as HTMLElement).textContent = p.name;
		});
		for (const rule of Object.keys(RULES)) this.oval.classList.toggle(`bad-${rule}`, broken.has(rule as FieldRule));
		PRESETS.forEach((p, i) => {
			this.plans[i]?.setAttribute("aria-pressed", String(p.id === this.preset));
		});
		this.counts.replaceChildren(
			...(Object.keys(RULES) as FieldRule[])
				.filter((rule) => !this.o.alley || rule !== "outside")
				.map((rule) =>
					h(
						"p",
						{ class: broken.has(rule) ? "bad" : "" },
						h("span", null, RULES[rule]),
						h("b", null, `${counts[rule].have} of ${counts[rule].max}`),
					),
				),
		);
		this.who.textContent = names[this.chosen] ?? "";
		const text = problems[0]?.text ?? "Drag a fielder, or choose one and press where they should go.";
		if (this.says.textContent !== text) this.says.textContent = text;
		this.says.classList.toggle("bad", !ok);
		this.ok.disabled = !ok;
	}
}
