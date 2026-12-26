import logo from "../../assets/logo.svg?raw";
import { TEAMS, type TeamId } from "../data/teams.ts";
import { type TimeOfDay, VENUES, type VenueId } from "../data/venues.ts";
import type { Bind } from "../game/input.ts";
import { desktop, load } from "../platform.ts";
import { ACHIEVEMENTS, type Career } from "../profile.ts";
import type { SavedMatch } from "../sim/savegame.ts";
import { carousel } from "./carousel.ts";
import { h } from "./dom.ts";
import { key, padBar } from "./prompts.ts";
import { options, type Settings, type SettingsHooks, saveSettings, settingsScreen } from "./settings.ts";

const REPO = "https://github.com/arkits/eden";

const picture = (id: string) => `/menu/${id}.webp`;
const groundPicture = (venue: VenueId, time: TimeOfDay) =>
	picture(time === VENUES[venue].time ? venue : `${venue}-${time}`);
type Child = HTMLElement | string | false | undefined;

/** Main menu and match set-up. Resolves when the player starts a match, with a save if they chose to go on with one. */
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
		const el = h("main", { class: "title" });
		root.append(el);
		const start = (from?: SavedMatch) => {
			el.remove();
			resolve(from);
		};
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
		const main = (at = 0) => {
			const earned = Object.keys(career.profile.earned).length;
			const item = (label: string, go: () => void, note?: string) =>
				h("button", { type: "button", onclick: go, onpointerenter: point }, label, note && h("small", null, note));
			show(
				"main",
				`.menu button:nth-child(${at + 1})`,
				name,
				h(
					"nav",
					{ class: "menu", "aria-label": "Main menu" },
					saved && item("Continue match", () => start(saved), `${VENUES[saved.venue].name}. ${saved.summary}`),
					item("New match", team),
					item("Settings", () => void settingsScreen(root, s, hooks)),
					item("How to play", () => void howTo(root)),
					item("Achievements", () => achievements(root, career), `${earned} of ${ACHIEVEMENTS.length}`),
					desktop && item("Quit", () => desktop?.quit()),
				),
				h(
					"div",
					{ class: "foot" },
					h(
						"p",
						{ class: "note" },
						h("button", { type: "button", class: "link", onclick: () => credits(root) }, "Credits"),
						desktop
							? h("span", null, `Version ${desktop.version}`)
							: h("a", { href: REPO, target: "_blank", rel: "noreferrer" }, "Source on GitHub"),
					),
					padBar(),
				),
			);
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
		const tile = (id: string, cls: string, go: () => void, ...text: Child[]) =>
			h(
				"button",
				{ type: "button", class: `tile ${cls}`, "data-id": id, onclick: go, onpointerenter: point },
				h("img", { src: picture(id), alt: "" }),
				h("span", null, ...text),
			);

		const teams = (pick: (id: TeamId) => void, exclude?: TeamId) =>
			h(
				"div",
				{ class: "tiles choices" },
				...Object.values(TEAMS)
					.filter((t) => t.id !== exclude)
					.map((t) =>
						tile(
							t.id,
							`team-${t.id}`,
							() => pick(t.id),
							h("b", null, t.name),
							h("small", null, `Captain ${t.players.find((p) => p.captain)?.name}`),
						),
					),
			);

		const selectTeam = (id: TeamId, spectate: boolean) => {
			if (id === s.opponent) s.opponent = s.team;
			s.team = id;
			s.spectate = spectate;
			saveSettings(s);
			opponent();
		};

		const team = () => {
			step(
				"Choose your team",
				`[data-id="${s.spectate ? "watch" : s.team}"]`,
				() => main(saved ? 1 : 0),
				teams((id) => selectTeam(id, false)),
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
				teams((id) => selectTeam(id, true)),
			);

		const opponent = () =>
			step(
				`Who will play ${TEAMS[s.team].name}?`,
				`[data-id="${s.opponent}"]`,
				s.spectate ? watch : team,
				teams((id) => {
					set("opponent")(id);
					ground();
				}, s.team),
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
						tab: v.city,
						body: [
							h("img", { src: picture(v.id), alt: "" }),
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
			const photo = h("img", { src: groundPicture(s.venue, time), alt: "" });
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
						h("h3", { class: "fixture" }, `${TEAMS[s.team].name} v ${TEAMS[s.opponent].name}`),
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

		main();
		// So the pictures are there when the menus that use them open.
		for (const id of [...Object.keys(TEAMS), ...Object.keys(VENUES)]) new Image().src = picture(id);
	});
}

/** The mouse moves the same highlight as the keys and the controller, so only one thing is ever lit. */
const point = (e: PointerEvent) =>
	e.pointerType === "mouse" && (e.currentTarget as HTMLElement).focus({ preventScroll: true });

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
		h("p", { class: "lede" }, "Players and sponsors are fictional."),
		h("p", { class: "lede" }, "Made by Kindaworks. Sound effects and commentary were made with ElevenLabs."),
		h("p", { class: "lede" }, "Models, animation and code were made with the help of AI tools."),
		text,
	);
}
