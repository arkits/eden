/** How far the picture may shrink to keep up. */
const LEAST = 0.55;
/** Seconds at full speed before a sharper picture is tried, at first and at most. */
const PATIENCE = 9;
const MOST_PATIENCE = 144;
/** A sharper picture that lasts for this many seconds was not too much. */
const PROVEN = 20;

/** Trades resolution for frame rate, slowly and with hysteresis. */
export class Resolution {
	/** Pixels drawn for each CSS pixel. */
	scale: number;
	private slow = 0;
	private fast = 0;
	private patience = PATIENCE;
	/** Seconds since it last went up. */
	private since = Number.POSITIVE_INFINITY;

	constructor(scale: number) {
		this.scale = scale;
	}

	/** Take in how long a frame took. True if the picture is to be another size from now on. */
	step(dt: number, targetFps: number, max: number): boolean {
		if (dt > 0.2) return false;
		this.since += dt;
		this.slow = dt > 1.43 / targetFps ? this.slow + dt : Math.max(0, this.slow - dt * 0.6);
		this.fast = dt < 1.06 / targetFps ? this.fast + dt : 0;
		if (this.slow > 1.6 && this.scale > LEAST) {
			// Every change of size drops a frame and starts the still picture over. So when a sharper one turns out to be
			// too much, wait twice as long before the next try, and don't go up and down for the rest of the match.
			this.patience = this.since < PROVEN ? Math.min(MOST_PATIENCE, this.patience * 2) : PATIENCE;
			this.scale = Math.max(LEAST, this.scale * 0.86);
			this.slow = 0;
			return true;
		}
		if (this.fast > this.patience && this.scale < max) {
			this.scale = Math.min(max, this.scale * 1.1);
			this.fast = 0;
			this.since = 0;
			return true;
		}
		return false;
	}
}
