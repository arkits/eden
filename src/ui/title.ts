import { TEAMS } from "../data/teams.ts";
import { VENUES, type VenueId } from "../data/venues.ts";
import { h } from "./dom.ts";
import { options, type Settings, saveSettings, soundPanel } from "./settings.ts";

/** Title screen and match set-up. Resolves when the player starts a match. */
export function titleScreen(root: HTMLElement, s: Settings, applySound: () => void): Promise<void> {
	return new Promise((resolve) => {
		const set =
			<K extends keyof Settings>(k: K) =>
			(v: Settings[K]) => {
				s[k] = v;
				saveSettings(s);
			}; // prettier-ignore
		const el = h(
			"main",
			{ class: "title" },
			h(
				"div",
				{ class: "in" },
				h("h1", null, "Eden", h("small", null, "T20 cricket")),
				h(
					"form",
					{ class: "form", onsubmit: (e: Event) => e.preventDefault() },
					options(
						"Your team",
						[
							{ value: "ind", label: TEAMS.ind.name, cls: "team-ind" },
							{ value: "pak", label: TEAMS.pak.name, cls: "team-pak" },
							{ value: "watch", label: "Watch", cls: "" },
						],
						s.team,
						set("team"),
						"teams",
					),
					options(
						"Ground",
						(Object.keys(VENUES) as VenueId[]).map((v) => ({
							value: v,
							label: VENUES[v].name,
							note: `${VENUES[v].city}, ${VENUES[v].time}`,
						})),
						s.venue,
						set("venue"),
					),
					options(
						"Overs a side",
						[2, 5, 10, 20].map((n) => ({ value: n, label: n === 20 ? "20 (full T20)" : String(n) })),
						s.overs,
						set("overs"),
					),
					options(
						"Difficulty",
						[
							{ value: "easy", label: "Easy" },
							{ value: "medium", label: "Medium" },
							{ value: "hard", label: "Hard" },
						],
						s.difficulty,
						set("difficulty"),
					),
					h(
						"div",
						{ class: "btns" },
						h(
							"button",
							{
								type: "button",
								class: "btn",
								onclick: () => {
									el.remove();
									resolve();
								},
							},
							"Play",
						),
						h(
							"button",
							{
								type: "button",
								class: "btn quiet",
								"aria-expanded": "false",
								onclick: (e: Event) => {
									more.hidden = !more.hidden;
									(e.currentTarget as HTMLElement).setAttribute("aria-expanded", String(!more.hidden));
								},
							},
							"Settings",
						),
						h("button", { type: "button", class: "btn quiet", onclick: () => howTo(root) }, "How to play"),
					),
				),
				h(
					"p",
					{ class: "note" },
					"Players and sponsors are fictional. ",
					h("a", { href: "https://github.com/arkits/eden", target: "_blank", rel: "noreferrer" }, "Source on GitHub"),
				),
			),
		); // prettier-ignore
		const more = h(
			"div",
			{ class: "form", hidden: true },
			options(
				"Graphics",
				(["auto", "low", "medium", "high", "ultra"] as const).map((q) => ({
					value: q,
					label: q[0]?.toUpperCase() + q.slice(1),
				})),
				s.quality,
				set("quality"),
			),
			options(
				"Running between wickets",
				[
					{ value: true, label: "Assisted" },
					{ value: false, label: "Manual" },
				],
				s.autoRun,
				set("autoRun"),
			),
			soundPanel(s, applySound),
		); // prettier-ignore
		el.querySelector(".form")?.after(more);
		root.append(el);
	});
}

const KEYS: [string, [string, string][]][] = [
	[
		"Batting",
		[
			["Arrow keys", "Hold a direction to aim the shot. The ring under the batter shows where it will go."],
			["Space", "Play the shot along the ground. Press as the ball reaches the batter."],
			["K", "Loft it over the infield"],
			["L", "Defend"],
			["R", "Call another run"],
			["F", "Send the batters back"],
			["C", "Switch between the TV and batter cameras"],
		],
	],
	[
		"Bowling",
		[
			["1 to 5", "Choose the type of ball"],
			["Arrow keys", "Move the landing spot"],
			["Space", "Start the run-up, then press again on the gold band. Too late is a no-ball."],
			["G", "Change the field"],
			["V", "Review an lbw decision"],
		],
	],
	[
		"Any time",
		[
			["Enter", "Skip replays and cutscenes"],
			["N", "Simulate the rest of the over"],
			["Esc", "Pause, scorecard and settings"],
		],
	],
]; // prettier-ignore

export function howTo(root: HTMLElement) {
	const el = h(
		"div",
		{ class: "panel", role: "dialog", "aria-modal": "true" },
		h(
			"div",
			{ class: "card" },
			h(
				"header",
				null,
				h("h2", null, "How to play"),
				h("button", { class: "btn", onclick: () => el.remove() }, "Done"),
			),
			h(
				"div",
				{ class: "body" },
				...KEYS.map(([name, rows]) =>
					h(
						"table",
						null,
						h("tr", null, h("th", { colspan: 2 }, name)),
						...rows.map(([k, t]) =>
							h(
								"tr",
								null,
								h("td", { style: { width: "24%" } }, h("kbd", null, k)),
								h("td", { style: { "text-align": "left" } }, t),
							),
						),
					),
				),
				h(
					"p",
					{ class: "lede" },
					"With no direction held, the batter picks a natural stroke for the ball. Phones and tablets get on-screen controls, and gamepads work too.",
				),
			),
		),
	);
	root.append(el);
	el.querySelector<HTMLElement>("button")?.focus();
}
