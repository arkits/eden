/**
 * Matches played out for the trailer and screenshots. Both lists repeat, one entry a ball.
 * `plan` is batting: button, aim x, aim y, seconds late. `balls` is bowling: variation, then where it lands
 * (x across the pitch, z towards the batter; yorkers are near 8.6, a good length near 4).
 */
export const SCENES = {
	night: { query: { auto: "ind", bat: "ind", overs: 20, seed: 10, venue: "marine" } },
	day: { query: { auto: "ind", bat: "pak", overs: 20, seed: 55, venue: "shalimar" } },
	/** Nobody at the controls, for the pictures television would show. */
	watch: { query: { auto: "watch", team: "ind", opponent: "aus", bat: "aus", overs: 20, seed: 21, venue: "marine" } },
	watchday: { query: { auto: "watch", team: "ind", opponent: "eng", bat: "ind", overs: 20, seed: 33, venue: "lords" } },
	chase: {
		query: { auto: "ind", bat: "ind", overs: 2, seed: 10, venue: "marine" },
		plan: [
			["loft", 1, 0.3],
			["loft", -1, 0.3],
			["ground", 1, 0.5],
			["loft", 0.8, 0.8],
			["loft", -0.8, 0.7],
			["ground", -0.6, 0.6],
		],
	},
	win: { query: { auto: "ind", bat: "ind", overs: 2, seed: 14, venue: "marine" } },
	bowl: {
		query: { auto: "ind", bat: "pak", overs: 2, seed: 55, venue: "shalimar" },
		balls: [
			[1, 0, 8.7],
			[0, 0, 4.6],
			[1, 0.05, 5],
			[3, 0, 8.5],
			[4, 0.1, 4.8],
			[1, 0.1, 8.4],
		],
	},
};
SCENES.win.plan = SCENES.chase.plan;
