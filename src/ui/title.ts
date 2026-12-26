import { TEAMS } from "../data/teams.ts";
import { VENUES, type VenueId } from "../data/venues.ts";
import type { Bind } from "../game/input.ts";
import { desktop, load } from "../platform.ts";
import { ACHIEVEMENTS, type Career } from "../profile.ts";
import type { SavedMatch } from "../sim/savegame.ts";
import { h } from "./dom.ts";
import { key, padBar } from "./prompts.ts";
import { options, type Settings, type SettingsHooks, saveSettings, settingsScreen } from "./settings.ts";

const REPO = "https://github.com/arkits/eden";

/** Title screen and match set-up. Resolves when the player starts a match, with a save if they chose to go on with one. */
export function titleScreen(
	root: HTMLElement,
	s: Settings,
	career: Career,
	hooks: SettingsHooks,
): Promise<SavedMatch | undefined> {
	return new Promise((resolve) => {
		const saved = load<SavedMatch>("match");
		const set =
			<K extends keyof Settings>(k: K) =>
			(v: Settings[K]) => {
				s[k] = v;
				saveSettings(s);
			};
		const start = (from?: SavedMatch) => {
			el.remove();
			resolve(from);
		};
		const earned = Object.keys(career.profile.earned).length;
		const el = h(
			"main",
			{ class: "title" },
			h(
				"div",
				{ class: "in" },
				h("h1", null, "Eden", h("small", null, "T20 cricket")),
				saved &&
					h(
						"button",
						{ type: "button", class: "btn resume", onclick: () => start(saved) },
						"Continue match",
						h("small", null, `${VENUES[saved.venue].name}. ${saved.summary}`),
					),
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
						[
							{ value: 2, label: "2" },
							{ value: 5, label: "5" },
							{ value: 10, label: "10" },
							{ value: 20, label: "20 (full T20)" },
							{ value: 50, label: "50 (one-day)" },
						],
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
						h("button", { type: "button", class: "btn play", onclick: () => start() }, saved ? "New match" : "Play"),
						h(
							"button",
							{ type: "button", class: "btn quiet", onclick: () => void settingsScreen(root, s, hooks) },
							"Settings",
						),
						h("button", { type: "button", class: "btn quiet", onclick: () => howTo(root) }, "How to play"),
						h(
							"button",
							{ type: "button", class: "btn quiet", onclick: () => careerScreen(root, career) },
							`Career ${earned}/${ACHIEVEMENTS.length}`,
						),
						desktop && h("button", { type: "button", class: "btn quiet", onclick: () => desktop?.quit() }, "Quit"),
					),
				),
				h(
					"div",
					{ class: "foot" },
					h(
						"p",
						{ class: "note" },
						"Players and sponsors are fictional. ",
						h("button", { type: "button", class: "link", onclick: () => credits(root) }, "Credits"),
						" ",
						desktop
							? `Version ${desktop.version}`
							: h("a", { href: REPO, target: "_blank", rel: "noreferrer" }, "Source on GitHub"),
					),
					padBar(),
				),
			),
		); // prettier-ignore
		root.append(el);
		el.querySelector<HTMLElement>(saved ? ".resume" : ".play")?.focus({ preventScroll: true });
	});
}

/** A read-only screen with one button to close it. */
function sheet(root: HTMLElement, title: string, ...body: (HTMLElement | string)[]): Promise<void> {
	const back = document.activeElement as HTMLElement | null;
	let close = () => {};
	const closed = new Promise<void>((resolve) => {
		close = () => {
			el.remove();
			back?.focus();
			resolve();
		};
	});
	const el = h(
		"div",
		{ class: "panel", role: "dialog", "aria-modal": "true", "aria-label": title },
		h(
			"div",
			{ class: "card" },
			h(
				"header",
				null,
				h("h2", null, title),
				h("button", { class: "btn", "data-back": "", onclick: () => close() }, "Done"),
			),
			h("div", { class: "body" }, ...body),
			padBar(),
		),
	);
	root.append(el);
	el.querySelector<HTMLElement>("button")?.focus();
	return closed;
}

const HOW: [string, [Bind | "aim", string][]][] = [
	[
		"Batting",
		[
			["aim", "Hold a direction to aim the shot. The ring under the batter shows where it will go."],
			["ground", "Play the shot along the ground. Press as the ball reaches the batter."],
			["loft", "Loft it over the infield"],
			["defend", "Defend"],
			["run", "Call another run"],
			["back", "Send the batters back"],
			["camera", "Switch between the TV and batter cameras"],
		],
	],
	[
		"Bowling",
		[
			["next", "Choose the type of ball. Number keys work too."],
			["aim", "Move the landing spot"],
			["ground", "Start the run-up, then press again on the gold band. Too late is a no-ball."],
			["field", "Change the field"],
			["review", "Review an lbw decision"],
		],
	],
	[
		"Any time",
		[
			["skip", "Skip replays and cutscenes"],
			["pause", "Pause, scorecard and settings"],
		],
	],
];

export function howTo(root: HTMLElement) {
	return sheet(
		root,
		"How to play",
		...HOW.map(([name, rows]) =>
			h(
				"table",
				{ class: "how-to" },
				h("tr", null, h("th", { colspan: 2 }, name)),
				...rows.map(([k, t]) => h("tr", null, h("td", null, key(k)), h("td", null, t))),
			),
		),
		h("p", { class: "lede" }, "With no direction held, the batter picks a natural stroke for the ball."),
	);
}

function careerScreen(root: HTMLElement, career: Career) {
	const { totals: t, best, earned } = career.profile;
	const over = (b: number) => `${Math.floor(b / 6)}.${b % 6}`;
	const stat = (label: string, value: string | number) => h("div", null, h("b", null, value), label);
	const none = "None yet";
	sheet(
		root,
		"Career",
		h(
			"div",
			{ class: "totals" },
			stat("Matches", t.matches),
			stat("Won", t.wins),
			stat("Runs", t.runs.toLocaleString("en")),
			stat("Strike rate", t.balls ? Math.round((t.runs / t.balls) * 100) : 0),
			stat("Fours", t.fours),
			stat("Sixes", t.sixes),
			stat("Wickets", t.wickets),
			stat("Overs bowled", over(t.ballsBowled)),
			stat("Economy", t.ballsBowled ? ((t.runsAgainst * 6) / t.ballsBowled).toFixed(2) : "0"),
			stat("Best score", best.score ? `${best.score.runs} (${best.score.balls})` : none),
			stat("Best bowling", best.bowling ? `${best.bowling.w}/${best.bowling.r}` : none),
			stat("Perfect shots", t.perfect),
		),
		h("h3", null, `Achievements ${Object.keys(earned).length} of ${ACHIEVEMENTS.length}`),
		h(
			"ul",
			{ class: "awards" },
			...ACHIEVEMENTS.map((a) => {
				const got = earned[a.id];
				const p = a.progress;
				return h(
					"li",
					{ class: got ? "got" : "" },
					h("img", { src: `/achievements/${a.id}.png`, alt: "", width: 64, height: 64 }),
					h(
						"div",
						null,
						h("b", null, a.name),
						h("span", null, a.text),
						!got &&
							p !== undefined &&
							h("span", null, `${Math.min(t[p.stat], p.goal).toLocaleString("en")} of ${p.goal.toLocaleString("en")}`),
					),
				);
			}),
		),
	);
}

function credits(root: HTMLElement) {
	const text = h("pre", { class: "legal", tabindex: 0 }, "Loading");
	void fetch("/licenses.txt")
		.then((r) => r.text())
		.then((t) => {
			text.textContent = t;
		});
	sheet(
		root,
		"Credits",
		h("p", { class: "lede" }, "Made by Kindaworks. Sound effects and commentary were made with ElevenLabs."),
		h("p", { class: "lede" }, "Models, animation and code were made with the help of AI tools."),
		text,
	);
}
