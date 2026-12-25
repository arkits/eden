/** Thrown through every pending wait when a match is abandoned. */
export class Abandoned extends Error {
	override name = "Abandoned";
}

type Step = (game: number, real: number) => boolean | undefined;
interface Task {
	step: Step;
	resolve: () => void;
	reject: (e: Error) => void;
}

/** Runs match scripts written as async functions, one step per frame, on game time. */
export class Clock {
	/** Seconds of game time. Slows down with `scale`. */
	now = 0;
	/** Seconds of real time while not paused. */
	real = 0;
	scale = 1;
	paused = false;
	private tasks: Task[] = [];
	private closed = false;

	/** Call `step` every frame until it returns true. */
	each(step: Step): Promise<void> {
		if (this.closed) return Promise.reject(new Abandoned());
		return new Promise((resolve, reject) => this.tasks.push({ step, resolve, reject }));
	}
	/** Wait in real seconds, or until `early` says so. */
	wait(seconds: number, early?: () => boolean): Promise<void> {
		const end = this.real + seconds;
		return this.each(() => this.real >= end || early?.());
	}

	tick(dt: number): number {
		if (this.paused) return 0;
		const game = dt * this.scale;
		this.now += game;
		this.real += dt;
		const run = this.tasks;
		this.tasks = [];
		for (const t of run) {
			try {
				if (t.step(game, dt)) t.resolve();
				else this.tasks.push(t);
			} catch (e) {
				t.reject(e as Error);
			}
		}
		return game;
	}

	close() {
		this.closed = true;
		for (const t of this.tasks.splice(0)) t.reject(new Abandoned());
	}
}
