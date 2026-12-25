/** Everything the player can ask for, whichever device it came from. */
export type Action =
	| "ground"
	| "loft"
	| "defend"
	| "run"
	| "back"
	| "review"
	| "camera"
	| "field"
	| "sim"
	| "pause"
	| "skip"
	| `pick${1 | 2 | 3 | 4 | 5}`;

const KEYS: Record<string, Action> = {
	Space: "ground",
	KeyJ: "ground",
	KeyK: "loft",
	ShiftLeft: "loft",
	ShiftRight: "loft",
	KeyL: "defend",
	KeyR: "run",
	KeyF: "back",
	KeyV: "review",
	KeyC: "camera",
	KeyG: "field",
	KeyN: "sim",
	Escape: "pause",
	KeyP: "pause",
	Enter: "skip",
	Digit1: "pick1",
	Digit2: "pick2",
	Digit3: "pick3",
	Digit4: "pick4",
	Digit5: "pick5",
};
const AIM: Record<string, [number, number]> = {
	ArrowUp: [0, 1],
	KeyW: [0, 1],
	ArrowDown: [0, -1],
	KeyS: [0, -1],
	ArrowLeft: [-1, 0],
	KeyA: [-1, 0],
	ArrowRight: [1, 0],
	KeyD: [1, 0],
};
const PAD: Record<number, Action> = {
	0: "ground",
	1: "loft",
	2: "defend",
	3: "run",
	4: "back",
	5: "review",
	8: "camera",
	9: "pause",
	12: "pick1",
	15: "pick2",
	13: "pick3",
	14: "pick4",
};

export class Input {
	private readonly held = new Set<string>();
	private readonly listeners = new Set<(a: Action) => void>();
	private readonly padHeld = new Set<number>();
	private stick = { x: 0, y: 0 };
	private padStick = { x: 0, y: 0 };
	readonly touch = matchMedia("(pointer: coarse)").matches;

	constructor() {
		addEventListener("keydown", (e) => {
			if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
			if (e.code in AIM) {
				this.held.add(e.code);
				e.preventDefault();
			}
			const a = KEYS[e.code];
			if (!a || e.ctrlKey || e.metaKey || e.altKey) return;
			// Let a focused button take its own key press.
			if (e.target instanceof HTMLButtonElement && (e.code === "Space" || e.code === "Enter")) return;
			e.preventDefault();
			if (!e.repeat) this.emit(a);
		});
		addEventListener("keyup", (e) => this.held.delete(e.code));
		addEventListener("blur", () => this.held.clear());
	}

	on(fn: (a: Action) => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}
	emit(a: Action) {
		for (const fn of [...this.listeners]) fn(a);
	}
	setStick(x: number, y: number) {
		this.stick = { x, y };
	}

	/** Screen-space aim, +x right and +y up, length up to 1. */
	aim(): { x: number; y: number } {
		let x = this.stick.x + this.padStick.x;
		let y = this.stick.y + this.padStick.y;
		for (const k of this.held) {
			const d = AIM[k];
			if (d) {
				x += d[0];
				y += d[1];
			}
		}
		const l = Math.hypot(x, y);
		return l > 1 ? { x: x / l, y: y / l } : { x, y };
	}

	/** Gamepads have no events, so poll once a frame. */
	poll() {
		const pad = navigator.getGamepads?.().find((p) => p?.connected);
		if (!pad) return;
		const dead = (v = 0) => (Math.abs(v) < 0.22 ? 0 : v);
		this.padStick = { x: dead(pad.axes[0]), y: -dead(pad.axes[1]) };
		pad.buttons.forEach((b, i) => {
			if (b.pressed && !this.padHeld.has(i)) {
				this.padHeld.add(i);
				const a = PAD[i];
				if (a) this.emit(a);
			} else if (!b.pressed) this.padHeld.delete(i);
		});
	}
}
