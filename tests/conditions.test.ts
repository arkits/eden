import { expect, test } from "vitest";
import { VENUES } from "../src/data/venues.ts";
import { conditions, dew, slippery } from "../src/sim/conditions.ts";
import { Match } from "../src/sim/rules.ts";

const night = { ...VENUES.marine, time: "night" as const };
const day = { ...night, time: "day" as const };

function after(balls: number, innings: 1 | 2) {
	const m = new Match(20, "ind");
	if (innings === 2) {
		m.current.complete = true;
		m.nextInnings();
	}
	m.current.balls = balls;
	return m;
}

test("dew settles only at night, only on the side bowling second, and it builds up", () => {
	expect(dew(after(60, 1), night)).toBe(0);
	expect(dew(after(60, 2), day)).toBe(0);
	expect(dew(after(0, 2), night)).toBeGreaterThan(0);
	expect(dew(after(100, 2), night)).toBeGreaterThan(dew(after(20, 2), night));
});

test("a wet ball skids on, turns less and slips out of hands, but only a little", () => {
	const [wet, dry] = [conditions(after(110, 2), night), conditions(after(110, 2), day)];
	expect(wet.pace).toBeGreaterThan(dry.pace);
	expect(wet.bounce).toBeLessThan(dry.bounce);
	expect(wet.turn).toBeLessThan(dry.turn);
	expect(wet.turn).toBeGreaterThanOrEqual(dry.turn * 0.75);
	expect(slippery(after(110, 2), night)).toBeLessThanOrEqual(1.25);
	expect(slippery(after(110, 2), day)).toBe(1);
});

test("the new ball does the most, and nothing special once the powerplay is over", () => {
	const seam = (balls: number) => conditions(after(balls, 1), day).seam ?? 1;
	expect(seam(0)).toBeGreaterThan(seam(25));
	expect(seam(60)).toBe(1);
});
