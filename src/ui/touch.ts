import type { Action, Input } from "../game/input.ts";
import { h } from "./dom.ts";

/** Virtual stick and buttons for touch screens. */
export function touchControls(root: HTMLElement, input: Input): () => void {
	const nub = h("i");
	const stick = h("div", { class: "stick" }, nub);
	const move = (e: PointerEvent) => {
		const r = stick.getBoundingClientRect();
		const x = (e.clientX - r.left - r.width / 2) / (r.width / 2);
		const y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
		const l = Math.max(1, Math.hypot(x, y));
		nub.style.transform = `translate(${(x / l) * 40}px, ${(y / l) * 40}px)`;
		input.setStick(x / l, -y / l);
	};
	const across = (way: "prev" | "next", label: string, sign: string) => {
		const done = () => input.setStep(way, false);
		return h(
			"button",
			{
				"aria-label": label,
				onpointerdown: (e: PointerEvent) => {
					(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
					input.setStep(way, true);
				},
				onpointerup: done,
				onpointercancel: done,
			},
			sign,
		);
	};
	const stop = () => {
		nub.style.transform = "";
		input.setStick(0, 0);
	};
	stick.addEventListener("pointerdown", (e) => {
		stick.setPointerCapture(e.pointerId);
		move(e);
	});
	stick.addEventListener("pointermove", (e) => stick.hasPointerCapture(e.pointerId) && move(e));
	stick.addEventListener("pointerup", stop);
	stick.addEventListener("pointercancel", stop);
	const pad = (label: string, a: Action, cls = "") =>
		h("button", { class: cls, onpointerdown: () => input.emit(a) }, label);
	const el = h(
		"div",
		{ class: "touch" },
		h(
			"div",
			{ class: "move" },
			h("div", { class: "steps" }, across("prev", "Move left", "‹"), across("next", "Move right", "›")),
			stick,
		),
		h(
			"div",
			{ class: "pads" },
			pad("Defend", "defend"),
			pad("Loft", "loft"),
			pad("Run", "run", "run"),
			pad("Hit / Bowl", "ground", "main"),
		),
	);
	root.prepend(el);
	document.body.classList.add("is-touch");
	return () => {
		el.remove();
		// A button that goes while it is held never hears it let go.
		input.setStep("prev", false);
		input.setStep("next", false);
	};
}
