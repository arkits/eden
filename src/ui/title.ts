import logo from "../../assets/logo.svg?raw";
import { defaultOpponent, leagueOf, TEAMS, type TeamId } from "../data/teams.ts";
import { type TimeOfDay, VENUES } from "../data/venues.ts";
import type { Prompt } from "../game/input.ts";
import { desktop, load } from "../platform.ts";
import { ACHIEVEMENTS, type Career } from "../profile.ts";
import type { SavedMatch } from "../sim/savegame.ts";
import { carousel } from "./carousel.ts";
import { crest, fixture } from "./crest.ts";
import { h } from "./dom.ts";
import { fullButton } from "./fullscreen.ts";
import {
	type Child,
	type Destination,
	face,
	groundPicture,
	modeScreens,
	picture,
	point,
	type Start,
	view,
} from "./modes.ts";
import { art, type Drawing, drawing, turning } from "./motionArt.ts";
import { key, padBar } from "./prompts.ts";
import { options, type Settings, type SettingsHooks, saveSettings, settingsScreen } from "./settings.ts";
import { teamPicker } from "./teams.ts";

const REPO = "https://github.com/arkits/eden";

/** The mark from GitHub's own icon set. */
const GITHUB =
	'<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>';
const SPEAKER = '<path d="M0 5v6h3.4L8 15V1L3.4 5z"/>';
const stroke = (d: string) =>
	`${SPEAKER}<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`;
const SOUND_ON = stroke("M10.4 5.4a3.7 3.7 0 0 1 0 5.2M12.8 3a7 7 0 0 1 0 10");
const SOUND_OFF = stroke("M10.6 5.7l4.6 4.6M15.2 5.7l-4.6 4.6");
/** Main menu and match set-up. Resolves with what the player chose to play. `open` goes straight to one of the other modes. */
export function titleScreen(
	root: HTMLElement,
	s: Settings,
	career: Career,
	hooks: SettingsHooks,
	open?: Destination,
): Promise<Start> {
	return new Promise((resolve) => {
		const saved = load<SavedMatch>("match");
		const set =
			<K extends keyof Settings>(k: K) =>
			(v: Settings[K]) => {
				s[k] = v;
				saveSettings(s);
			};
		const el = h("main", { class: "title" });
		root.append(el);
		const begin = (what: Start) => {
			el.remove();
			resolve(what);
		};
		const start = (from?: SavedMatch) => begin({ mode: "match", from });
		const show = (cls: string, focus: string, ...body: Child[]) => {
			el.className = `title ${cls}`;
			el.replaceChildren(h("div", { class: "in" }, ...body));
			el.scrollTop = 0;
			const selected = el.querySelector<HTMLElement>(focus);
			selected?.focus({ preventScroll: true });
			selected?.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" });
		};

		const name = h("h1");
		name.innerHTML = logo;
		const sound = h("button", {
			type: "button",
			class: "icon",
			onpointerenter: point,
			onclick: () => {
				set("sound")(!s.sound);
				hooks.apply();
				drawSound();
			},
		});
		const drawSound = () => face(sound, s.sound ? SOUND_ON : SOUND_OFF, s.sound ? "Turn sound off" : "Turn sound on");
		drawSound();
		const main = (at?: string) => {
			const earned = Object.keys(career.profile.earned).length;
			/** Something to play, with a picture of it. */
			const tile = (label: string, image: string, go: () => void, note?: string) => {
				return h(
					"button",
					{ type: "button", class: "tile", "data-id": label, onclick: go, onpointerenter: point },
					art(image),
					h("span", null, h("b", null, label), note && h("small", null, note)),
				);
			};
			const mode = (label: string, what: Drawing, go: () => void, note?: string) =>
				tile(label, drawing(what), go, note);
			/** Everything else, in a row of words below. */
			const item = (label: string, go: () => void, note?: string) =>
				h(
					"button",
					{ type: "button", class: "item", "data-id": label, onclick: go, onpointerenter: point },
					label,
					note && h("small", null, note),
				);
			const resume = (from: SavedMatch) => {
				const { venue, first, second = "pak", summary } = from;
				return tile(
					"Continue match",
					turning(TEAMS[first].primary, TEAMS[second].secondary),
					() => start(from),
					`${VENUES[venue].name}. ${summary}`,
				);
			};
			show(
				"main opening",
				at ? `[data-id="${at}"]` : ".modes .tile",
				name,
				h(
					"nav",
					{ class: "modes", "aria-label": "Play" },
					h(
						"div",
						{ class: "single" },
						saved && resume(saved),
						mode("New match", "match", team, "Pick the teams, the ground and the overs"),
					),
					mode("Tournament", "cup", modes.tournament, modes.cup() ?? "The Championship Cup"),
					mode("Scenarios", "scenarios", modes.scenarios, `${modes.medals()} medals`),
					mode("Practice nets", "nets", modes.nets, "Work on your timing"),
					mode("Tutorial", "tutorial", () => begin({ mode: "tutorial" }), "Batting and bowling"),
					mode("Photo mode", "photo", () => begin({ mode: "photo" }), "Pose players"),
				),
				h(
					"div",
					{ class: "foot" },
					h(
						"nav",
						{ class: "items", "aria-label": "More" },
						// Sound can be switched there as well.
						item("Settings", () => void settingsScreen(root, s, hooks).then(drawSound)),
						item("How to play", () => void howTo(root)),
						item("Achievements", () => achievements(root, career), `${earned} of ${ACHIEVEMENTS.length}`),
						desktop && item("Quit", () => desktop?.quit()),
					),
					h(
						"p",
						{ class: "note" },
						sound,
						fullButton({ class: "icon", onpointerenter: point }),
						!desktop &&
							face(
								h("a", { class: "icon", href: REPO, target: "_blank", rel: "noreferrer", onpointerenter: point }),
								GITHUB,
								"Source on GitHub",
							),
						h("button", { type: "button", class: "link", onclick: () => credits(root) }, "Credits"),
						desktop && h("span", null, `Version ${desktop.version}`),
					),
					padBar(),
				),
			);
			// Every picture plays once to begin with. After that only the one that is lit does.
			setTimeout(() => el.classList.remove("opening"), 2600);
		};

		/** One step of setting up a match, with a way back to the step before. */
		const step = (title: string, focus: string, back: () => void, ...body: Child[]) =>
			show(
				"setup",
				focus,
				h(
					"header",
					null,
					h("button", { type: "button", class: "return", "data-back": "", onclick: back }, "Back"),
					h("h2", null, title),
				),
				...body,
				padBar(),
			);
		const selectTeam = (id: TeamId, spectate: boolean) => {
			if (id === s.opponent) s.opponent = s.team;
			s.team = id;
			// Offer a side from the same competition first. Any other can still be picked.
			if (leagueOf(id) !== leagueOf(s.opponent)) s.opponent = defaultOpponent(id);
			s.spectate = spectate;
			saveSettings(s);
			opponent();
		};

		const team = () => {
			step(
				"Choose your team",
				`[data-id="${s.spectate ? "watch" : s.team}"]`,
				() => main("New match"),
				teamPicker(s.team, (id) => selectTeam(id, false)),
				h(
					"button",
					{ type: "button", class: "watch", "data-id": "watch", onclick: watch, onpointerenter: point },
					"Watch a match",
					h("small", null, "The computer plays both sides"),
				),
			);
		};

		const watch = () =>
			step(
				"Choose the first team",
				`[data-id="${s.team}"]`,
				team,
				teamPicker(s.team, (id) => selectTeam(id, true)),
			);

		const opponent = () =>
			step(
				`Who will play ${TEAMS[s.team].name}?`,
				`[data-id="${s.opponent}"]`,
				s.spectate ? watch : team,
				teamPicker(
					s.opponent,
					(id) => {
						set("opponent")(id);
						ground();
					},
					s.team,
				),
			);

		const ground = () => {
			step(
				"Choose a stadium",
				`[data-id="${s.venue}"]`,
				opponent,
				carousel(
					"Stadiums",
					"stadium",
					Object.values(VENUES).map((v) => ({
						id: v.id,
						tab: v.id === "gully" ? v.name : v.city,
						body: [
							...view(picture(v.id), v.id),
							h(
								"span",
								null,
								h("small", { class: "where" }, `${v.city} · Day or night`),
								h("b", null, v.name),
								h("small", null, v.blurb),
								h("i", { "aria-hidden": "true" }, "Play here"),
							),
						],
						pick: () => {
							if (s.venue !== v.id) s.time = v.time;
							set("venue")(v.id);
							match();
						},
					})),
					s.venue,
				),
			);
		};

		const match = () => {
			const venue = VENUES[s.venue];
			const time = s.time ?? venue.time;
			const [photo, lines] = view(groundPicture(s.venue, time), s.venue) as [HTMLImageElement, HTMLImageElement];
			const where = h("small", { class: "where" }, `${venue.city}, ${time}`);
			step(
				"Match settings",
				".play",
				ground,
				h(
					"div",
					{ class: "tiles" },
					h(
						"div",
						{ class: "form" },
						h("h3", { class: "fixture" }, fixture(s.team, s.opponent)),
						options<TimeOfDay>(
							"Time of day",
							[
								{ value: "day", label: "Day" },
								{ value: "night", label: "Night" },
							],
							time,
							(next) => {
								set("time")(next);
								photo.src = groundPicture(s.venue, next);
								where.textContent = `${venue.city}, ${next}`;
							},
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
						!s.spectate &&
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
						h("button", { type: "button", class: "btn play", onclick: () => start() }, "Start match"),
					),
					h(
						"div",
						{ class: "tile chosen" },
						photo,
						lines,
						h(
							"span",
							null,
							where,
							h("b", null, VENUES[s.venue].name),
							h("small", null, s.spectate ? "The computer plays both sides" : `You play as ${TEAMS[s.team].name}`),
						),
					),
				),
			);
		};

		const modes = modeScreens({ settings: s, set, step, begin, home: main });
		if (open) modes.open(open);
		else main();
		// So the pictures are there when the menus that use them open.
		for (const id of Object.keys(VENUES))
			for (const src of [picture(id), picture(`lines/${id}`)]) new Image().src = src;
		for (const id of Object.keys(TEAMS)) crest(id as TeamId);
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

const HOW: [string, [Prompt, string][]][] = [
	[
		"Batting",
		[
			["aim", "Hold a direction to aim the shot. The ring under the batter shows where it will go."],
			["ground", "Play the shot along the ground. Press as the ball reaches the batter."],
			["step", "Hold to move across the crease, before or after the ball is bowled. Get close enough to reach it."],
			["loft", "Loft it over the infield, or straight back over the keeper with a scoop or a ramp"],
			["defend", "Defend"],
			["advance", "Go down the pitch to a spinner or a full ball. Miss it with the keeper up and you are stumped."],
			["deep", "Hang back in the crease for a short ball. A full one will find you out."],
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
			["back", "Set the field: pick a plan, or drag anyone to where you want them"],
			["field", "Next field plan"],
			["review", "Review a decision"],
		],
	],
	[
		"Any time",
		[
			["skip", "Skip replays and cutscenes"],
			["pause", "Pause, replays, scorecard and settings"],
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

function achievements(root: HTMLElement, career: Career) {
	const { totals: t, best, earned } = career.profile;
	const over = (b: number) => `${Math.floor(b / 6)}.${b % 6}`;
	const stat = (label: string, value: string | number) => h("div", null, h("b", null, value), label);
	const none = "None yet";
	sheet(
		root,
		"Achievements",
		h("p", { class: "lede" }, `${Object.keys(earned).length} of ${ACHIEVEMENTS.length} earned`),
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
		h("h3", null, "Career"),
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
		h(
			"p",
			{ class: "lede" },
			"Players, kits and sponsors are fictional. Eden is not connected with any cricket board or league.",
		),
		h("p", { class: "lede" }, "Made by Kindaworks. Sound effects and commentary were made with ElevenLabs."),
		h("p", { class: "lede" }, "Models, animation and code were made with the help of AI tools."),
		text,
	);
}
