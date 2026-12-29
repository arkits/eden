/**
 * Milliseconds that a step takes when nothing else holds it up: the quickest of many short rounds.
 * Other work on the machine can only add time, so one round within the budget proves the code can keep it, and
 * the rounds stop there. Code that is too slow never has such a round, and gives its best after `limit` ms.
 */
export function quickest(budget: number, steps: number, step: (i: number) => void, limit = 3000): number {
	let best = Number.POSITIVE_INFINITY;
	const start = performance.now();
	while (best >= budget && performance.now() - start < limit) {
		const t0 = performance.now();
		for (let i = 0; i < steps; i++) step(i);
		best = Math.min(best, (performance.now() - t0) / steps);
	}
	return best;
}
