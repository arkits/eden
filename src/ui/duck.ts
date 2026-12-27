import duck from "../../assets/duck.svg?raw";
import { DEG, smoothstep } from "../core/math.ts";
import { draw } from "./charts.ts";

function leg(svg: SVGSVGElement, side: string, hip: number, ground: number) {
	const [outline, shin, foot] = svg.querySelectorAll(`.${side} > *`);
	return (phase: number, bob: number) => {
		// Sweep back on the ground, then lift the toes high on the way through.
		const lift = Math.max(0, Math.sin(phase));
		const x = hip + 26 * Math.cos(phase);
		const y = ground - lift * 15;
		const d = `M${hip} ${119 + bob}L${x} ${y}`;
		outline.setAttribute("d", d);
		shin.setAttribute("d", d);
		foot.setAttribute("transform", `translate(${x} ${y}) rotate(${-35 * lift * Math.cos(phase)})`);
	};
}

/** The top of the dismissal graphic doubles as the ground under the duck's feet. */
export function duckWalk(lower: HTMLElement) {
	const svg = draw(duck) as SVGSVGElement;
	lower.append(svg);
	const far = leg(svg, "far", 113, 155);
	const near = leg(svg, "near", 94, 157);
	const part = (name: string) => svg.querySelector(`.${name}`) as SVGElement;
	const body = part("body");
	const bat = part("bat");
	const head = part("head");
	const cap = part("cap");
	const mouth = part("mouth");
	const jaw = part("jaw");
	const call = part("call");

	return (progress: number, soundTime: number) => {
		svg.style.transform = `translateX(calc(${100 - 105 * progress}vw - ${100 * progress}%))`;
		const phase = progress * 17 * Math.PI;
		const bob = 3.5 * Math.cos(2 * phase);
		far(phase, bob);
		near(phase + Math.PI, bob);
		body.setAttribute("transform", `translate(0 ${bob})`);
		// Keep the toe of the bat scraping the ground as the wing bobs.
		bat.setAttribute("transform", `rotate(${28 - bob * 0.65} 113 111)`);

		// Peaks of the two calls in quack.mp3, in seconds from the start of the recording.
		const quack = (at: number) => 1 - smoothstep(0.06, 0.16, Math.abs(soundTime - at));
		const open = quack(0.21) + quack(0.7);
		head.setAttribute("transform", `rotate(${-6 + 4 * Math.sin(phase) + open * 20} 88 81)`);
		cap.setAttribute("transform", `rotate(${4 * Math.sin(2 * phase) - open * 6} 84 45)`);
		const angle = 31 * open;
		jaw.setAttribute("transform", `rotate(${-angle} 60 76)`);
		mouth.setAttribute("d", `M26 80L60 76L${60 - 34 * Math.cos(angle * DEG)} ${80 + 34 * Math.sin(angle * DEG)}Z`);
		call.setAttribute("opacity", String(open));
	};
}
