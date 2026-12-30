import type { Footwork } from "../sim/batting.ts";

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
	| "next"
	| "prev"
	| "sim"
	| "pause"
	| "skip"
	| `pick${1 | 2 | 3 | 4 | 5}`;
type Aim = "up" | "down" | "left" | "right";
/** The two ways across the crease. They share their keys with changing the ball, which only a bowler does. */
type Side = "prev" | "next";
/** Anything a key can be bound to. */
export type Bind = Action | Aim;
/** What an on-screen prompt can be for. */
export type Prompt = Bind | "aim" | "step" | "advance" | "deep";
export type Bindings = Partial<Record<Bind, string>>;
export type Device = "keys" | "touch" | "xbox" | "playstation" | "nintendo";
export type MenuMove = Aim | "accept" | "back" | "tab-prev" | "tab-next";

/**
 * Down the pitch / back foot use review (V / RB) and back (F / LB), which are otherwise free
 * before the ball is struck — leaving Q/E (and LT/RT) dedicated to lateral crease movement.
 */
const FEET: Partial<Record<Action, Footwork>> = { review: "advance", back: "back" };

/** First key in each list is the one shown on screen, and the one the player can change. */
const DEFAULTS: Record<Bind, string[]> = {
	up: ["KeyW", "ArrowUp"],
	down: ["KeyS", "ArrowDown"],
	left: ["KeyA", "ArrowLeft"],
	right: ["KeyD", "ArrowRight"],
	ground: ["Space", "KeyJ"],
	loft: ["KeyK", "ShiftLeft", "ShiftRight"],
	defend: ["KeyL"],
	run: ["KeyR"],
	back: ["KeyF"],
	review: ["KeyV"],
	camera: ["KeyC"],
	field: ["KeyG"],
	next: ["KeyE"],
	prev: ["KeyQ"],
	sim: ["KeyN"],
	pause: ["Escape", "KeyP"],
	skip: ["Enter", "NumpadEnter"],
	pick1: ["Digit1"],
	pick2: ["Digit2"],
	pick3: ["Digit3"],
	pick4: ["Digit4"],
	pick5: ["Digit5"],
};
const AIM: Record<Aim, [number, number]> = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] };
const isAim = (b: Bind): b is Aim => b in AIM;
const isSide = (b: Bind): b is Side => b === "prev" || b === "next";

/** Standard gamepad layout. */
const PAD: Record<number, Action> = {
	0: "ground",
	1: "loft",
	2: "defend",
	3: "run",
	4: "back",
	5: "review",
	8: "camera",
	9: "pause",
	12: "field",
	14: "prev",
	15: "next",
};
/** The triggers, and the D-pad, move the batter for as long as they are held. */
const PAD_LEFT = [6, 14];
const PAD_RIGHT = [7, 15];
const PAD_MENU: Record<number, MenuMove> = {
	0: "accept",
	1: "back",
	4: "tab-prev",
	5: "tab-next",
	9: "back",
	12: "up",
	13: "down",
	14: "left",
	15: "right",
};
const KEY_MENU: Record<string, MenuMove> = {
	ArrowUp: "up",
	ArrowDown: "down",
	ArrowLeft: "left",
	ArrowRight: "right",
	Escape: "back",
};
const PAD_NAMES = {
	xbox: ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu"],
	playstation: ["✕", "○", "□", "△", "L1", "R1", "L2", "R2", "Create", "Options"],
	nintendo: ["B", "A", "Y", "X", "L", "R", "ZL", "ZR", "−", "+"],
} as const;
const KEY_NAMES: Record<string, string> = {
	ArrowUp: "↑",
	ArrowDown: "↓",
	ArrowLeft: "←",
	ArrowRight: "→",
	Escape: "Esc",
	ShiftLeft: "Left Shift",
	ShiftRight: "Right Shift",
	ControlLeft: "Left Ctrl",
	ControlRight: "Right Ctrl",
	AltLeft: "Left Alt",
	AltRight: "Right Alt",
	NumpadEnter: "Num Enter",
	Backquote: "`",
	Minus: "-",
	Equal: "=",
	BracketLeft: "[",
	BracketRight: "]",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Backslash: "\\",
};
export const keyName = (code: string) => KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num ");

/** Browsers report pads by USB name, and Steam presents every controller as an Xbox one. */
export function padKind(id: string): "xbox" | "playstation" | "nintendo" {
	if (/054c|dualsense|dualshock|playstation|^wireless controller/i.test(id)) return "playstation";
	if (/057e|nintendo|joy-con|switch pro/i.test(id)) return "nintendo";
	return "xbox";
}

const OPPOSITE: Record<Aim, Aim> = { up: "down", down: "up", left: "right", right: "left" };
/** Milliseconds between letting go of two keys that still count as letting go of both together. */
const TOGETHER = 150;

/** The direction keys. While `keep` is on, a direction stays chosen after its keys are let go, until another is pressed. */
export class AimKeys {
	private readonly held = new Set<Aim>();
	private kept?: Set<Aim>;
	/** When one key was let go with another still down. */
	private loose?: number;

	press(k: Aim) {
		if (this.kept && !this.held.has(k)) {
			// The first key down starts a new choice. Any more pressed with it make a diagonal.
			if (!this.held.size) this.kept.clear();
			this.kept.delete(OPPOSITE[k]);
			this.kept.add(k);
			this.loose = undefined;
		}
		this.held.add(k);
	}
	release(k: Aim, now: number) {
		this.held.delete(k);
		this.loose = this.held.size ? now : undefined;
	}
	/** Let go of everything, without changing what was chosen. */
	drop() {
		this.held.clear();
		this.loose = undefined;
	}
	/** Start keeping what is pressed, beginning with whatever is down now, or stop and forget it. */
	keep(on: boolean) {
		this.kept = on ? new Set(this.held) : undefined;
		this.loose = undefined;
	}
	/** The picture is now seen from the other end, so the same way on the ground is the opposite way on the screen. */
	turn() {
		if (this.kept) this.kept = new Set([...this.kept].map((k) => OPPOSITE[k]));
	}
	/** What is down now. */
	get down(): Iterable<Aim> {
		return this.held;
	}
	chosen(now: number): Iterable<Aim> {
		if (!this.kept) return this.held;
		// One key of a pair was let go and the other was not, so the other is what they want.
		if (this.loose !== undefined && now - this.loose > TOGETHER) {
			this.kept = new Set(this.held);
			this.loose = undefined;
		}
		return this.kept;
	}
}

export class Input {
	private readonly keys = new AimKeys();
	private readonly held = new Set<Side>();
	private readonly listeners = new Set<(a: Action) => void>();
	private readonly padHeld = new Set<number>();
	private codes = new Map<string, Bind>();
	private bindings: Bindings = {};
	private stick = { x: 0, y: 0 };
	private padStick = { x: 0, y: 0 };
	private padStep = 0;
	private menuDir?: { move: Aim; next: number };
	readonly touch = matchMedia("(pointer: coarse)").matches && !window.desktop;
	device: Device = this.touch ? "touch" : "keys";
	rumbleOn = true;
	/** Set while a menu is open. Returns true if it took the move. */
	menu?: (move: MenuMove) => boolean;
	/** Set while the settings screen waits for a new key. */
	capture?: (code: string) => void;
	onDevice?: (d: Device) => void;

	constructor() {
		this.bind({});
		addEventListener(
			"keydown",
			(e) => {
				if (this.capture) {
					e.preventDefault();
					e.stopImmediatePropagation();
					if (!e.repeat) this.capture(e.code);
					return;
				}
				this.use("keys");
				const typing =
					e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && e.target.type !== "range");
				if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
				const move = KEY_MENU[e.code];
				if (move && this.menu?.(move)) {
					e.preventDefault();
					return;
				}
				const b = this.codes.get(e.code);
				if (!b) return;
				// Let a focused control take its own key press.
				const control = e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement;
				if (control && (e.code === "Space" || e.code === "Enter")) return;
				e.preventDefault();
				if (isAim(b)) this.keys.press(b);
				else if (isSide(b)) this.held.add(b);
				if (!isAim(b) && !e.repeat) this.emit(b);
			},
			true,
		);
		addEventListener("keyup", (e) => {
			const b = this.codes.get(e.code);
			if (!b) return;
			if (isAim(b)) this.keys.release(b, performance.now());
			else if (isSide(b)) this.held.delete(b);
		});
		addEventListener("blur", () => this.letGo());
		addEventListener("pointermove", (e) => {
			if (e.pointerType === "mouse" && Math.hypot(e.movementX, e.movementY) > 3) this.use("keys");
		});
	}

	/** Apply the player's own keys on top of the defaults. */
	bind(custom: Bindings) {
		this.bindings = custom;
		this.codes = new Map();
		for (const [b, codes] of Object.entries(DEFAULTS) as [Bind, string[]][])
			for (const c of custom[b] ? codes.slice(1) : codes) this.codes.set(c, b);
		// Chosen keys win over any default on the same key.
		for (const [b, c] of Object.entries(custom) as [Bind, string][]) this.codes.set(c, b);
		this.letGo();
	}
	private letGo() {
		this.held.clear();
		this.keys.drop();
	}
	/** Key shown for a binding on the keyboard. */
	key(b: Bind) {
		// The player may have given the usual key another job.
		const free = DEFAULTS[b].find((c) => this.codes.get(c) === b);
		return this.bindings[b] ?? free ?? (DEFAULTS[b][0] as string);
	}
	/** Text for an on-screen prompt, for whatever the player last touched. */
	prompt(p: Prompt): string[] {
		const b = p === "advance" ? "review" : p === "deep" ? "back" : p;
		if (this.device === "keys" || this.device === "touch")
			return b === "aim"
				? (["up", "left", "down", "right"] as const).map((x) => keyName(this.key(x)))
				: b === "step"
					? (["prev", "next"] as const).map((x) => keyName(this.key(x)))
					: [keyName(this.key(b))];
		const names = PAD_NAMES[this.device];
		if (b === "aim") return ["Left stick"];
		if (b === "step") return [names[6], names[7]];
		if (b === "skip") return [names[0]];
		if (b === "field") return ["D-pad ↑"];
		if (b === "next") return ["D-pad →"];
		if (b === "prev") return ["D-pad ←"];
		const button = Object.entries(PAD).find(([, a]) => a === b)?.[0];
		return button ? [names[Number(button) as 0] ?? ""] : [];
	}
	/** Pad button names for the footer of a menu, or undefined on a keyboard. */
	get pad(): { accept: string; back: string } | undefined {
		if (this.device === "keys" || this.device === "touch") return undefined;
		const n = PAD_NAMES[this.device];
		return { accept: n[0], back: n[1] };
	}

	/** The footwork this asks for, if it comes before the ball is hit. */
	footwork(a: Action): Footwork | undefined {
		return FEET[a];
	}

	private use(d: Device) {
		if (this.device === d || (this.touch && d === "keys")) return;
		this.device = d;
		this.onDevice?.(d);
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
		// A stick says where it points for itself, so a direction kept from the keys gives way to it.
		for (const k of Math.hypot(x, y) > 0.15 ? this.keys.down : this.keys.chosen(performance.now())) {
			x += AIM[k][0];
			y += AIM[k][1];
		}
		const l = Math.hypot(x, y);
		return l > 1 ? { x: x / l, y: y / l } : { x, y };
	}

	/** Whether a direction pressed on the keyboard stays chosen once it is let go. Turning it on or off forgets the last one. */
	keepAim(on: boolean) {
		this.keys.keep(on);
	}
	/** Point the kept direction the same way over the ground when the camera changes ends. */
	turnAim() {
		this.keys.turn();
	}

	/** Hold or let go of a way across, from an on-screen button. */
	setStep(way: Side, on: boolean) {
		if (on) this.held.add(way);
		else this.held.delete(way);
	}
	/** Which way across the screen the batter is asked to move: -1 left, +1 right. */
	step(): number {
		return Math.sign(Number(this.held.has("next")) - Number(this.held.has("prev")) + this.padStep);
	}

	/** Gamepads have no events, so poll once a frame. */
	poll(now = performance.now()) {
		const pads = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p?.connected);
		// Whichever pad was touched last, so a second controller lying on the sofa does no harm.
		const pad = pads.sort((a, b) => b.timestamp - a.timestamp)[0];
		if (!pad) {
			this.padStick = { x: 0, y: 0 };
			this.padStep = 0;
			return;
		}
		const x = pad.axes[0] ?? 0;
		const y = -(pad.axes[1] ?? 0);
		const l = Math.hypot(x, y);
		// Round dead zone, rescaled so small tilts still start from nothing.
		const k = l < 0.2 ? 0 : Math.min(1, (l - 0.2) / 0.75) / l;
		this.padStick = { x: x * k, y: y * k };
		const down = (list: number[]) => Number(list.some((i) => pad.buttons[i]?.pressed));
		this.padStep = down(PAD_RIGHT) - down(PAD_LEFT);
		if (l > 0.5 || pad.buttons.some((b) => b.pressed)) this.use(padKind(pad.id));

		if (this.menu) this.stickMenu(this.padStick, now);
		else this.menuDir = undefined;
		pad.buttons.forEach((b, i) => {
			if (!b.pressed) {
				this.padHeld.delete(i);
				return;
			}
			if (this.padHeld.has(i)) return;
			this.padHeld.add(i);
			const move = PAD_MENU[i];
			if (move && this.menu?.(move)) return;
			const a = PAD[i];
			if (a) this.emit(a);
		});
	}
	/** The stick steps through a menu, repeating while it is held over. */
	private stickMenu(s: { x: number; y: number }, now: number) {
		if (Math.hypot(s.x, s.y) < 0.5) {
			this.menuDir = undefined;
			return;
		}
		const move: Aim = Math.abs(s.x) > Math.abs(s.y) ? (s.x > 0 ? "right" : "left") : s.y > 0 ? "up" : "down";
		if (this.menuDir?.move === move && now < this.menuDir.next) return;
		const wait = this.menuDir?.move === move ? 130 : 380;
		this.menuDir = { move, next: now + wait };
		this.menu?.(move);
	}

	/** A short buzz: bat on ball, stumps, a dropped catch. */
	rumble(strong: number, weak: number, ms: number) {
		if (!this.rumbleOn || this.device === "keys" || this.device === "touch") return;
		for (const p of navigator.getGamepads?.() ?? [])
			p?.vibrationActuator
				?.playEffect("dual-rumble", { duration: ms, strongMagnitude: strong, weakMagnitude: weak })
				.catch(() => {});
	}
}
