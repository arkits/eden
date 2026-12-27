import sheet from "../../assets/duck.webp";
import { h } from "./dom.ts";

/** Start loading at the fall of the wicket, before the cut to the walk. */
export class DuckWalk {
	private readonly frames = h("img", { src: sheet, alt: "Out for a duck" });
	readonly element = h("div", { class: "duck" }, this.frames);

	step(progress: number, soundTime: number) {
		// Two rows of four poses per stride. The last row repeats the footwork with the bill open.
		const frame = Math.floor(progress * 56) % 8;
		const calling = (soundTime >= 0.1 && soundTime < 0.34) || (soundTime >= 0.58 && soundTime < 0.82);
		const row = calling ? 2 : Math.floor(frame / 4);
		this.frames.style.transform = `translate(${-(frame % 4) * 25}%, ${(-row * 100) / 3}%)`;

		// The raised head puts the feet 16 pixels lower in a 362px cell. Keep them on the score graphic.
		const down = calling ? 6 : 22;
		this.element.style.transform = `translate(calc(${100 - 105 * progress}vw - ${100 * progress}%), ${(down * 100) / 362}%)`;
	}
}
