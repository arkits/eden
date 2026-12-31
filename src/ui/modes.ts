import { TEAMS, type TeamId } from "../data/teams.ts";
import { type TimeOfDay, VENUES, type VenueId } from "../data/venues.ts";
import { load, save } from "../platform.ts";
import type { Difficulty } from "../sim/ai.ts";
import type { SavedMatch } from "../sim/savegame.ts";
import {
	challenge,
	type Grade,
	goalText,
	MEDALS,
	type Medal,
	openBook,
	SCENARIOS,
	type Scenario,
	type ScenarioBook,
	scenarioById,
} from "../sim/scenarios.ts";
import {
	champion,
	createTournament,
	type Fixture,
	fixturesOf,
	nrrText,
	openTournament,
	othersFixture,
	playerFixture,
	QUALIFIERS,
	simulateOthers,
	standings,
	type Tournament,
	type TournamentSize,
} from "../sim/tournament.ts";
import { crest, fixture } from "./crest.ts";
import { h } from "./dom.ts";
import { art, drawing } from "./motionArt.ts";
import { options, type Settings } from "./settings.ts";
import { teamPicker } from "./teams.ts";

/** What the player chose to play. */
export type Start =
	| { mode: "tutorial" }
	| { mode: "match"; from?: SavedMatch }
	| { mode: "scenario"; id: string }
	| { mode: "tournament" }
	| { mode: "nets"; enclosed: boolean }
	| { mode: "photo" };
/** Where to pick the menus up again after playing something other than a single match. */
export type Destination =
	| { mode: "scenario"; id: string; grade?: Grade; text?: string; best?: boolean }
	| { mode: "tournament" }
	| { mode: "nets" };

export type Child = HTMLElement | string | false | undefined;

/** What these screens borrow from the title screen. */
interface Host {
	settings: Settings;
	set: <K extends keyof Settings>(k: K) => (v: Settings[K]) => void;
	step: (title: string, focus: string, back: () => void, ...body: Child[]) => void;
	begin: (what: Start) => void;
	home: (at?: string) => void;
}

export const picture = (id: string) => `/menu/${id}.webp`;
export const groundPicture = (venue: VenueId, time: TimeOfDay) =>
	picture(time === VENUES[venue].time ? venue : `${venue}-${time}`);
/** A ground drawn in lines, over the photograph from the same place, which shows through on the one that is chosen. */
export const view = (photo: string, lines: string) => [
	h("img", { class: "real", src: photo, alt: "" }),
	h("img", { class: "drawing", src: picture(`lines/${lines}`), alt: "" }),
];
const groundView = (venue: VenueId, time: TimeOfDay) => view(groundPicture(venue, time), venue);
/** Draw an icon in a button, and name it for screen readers and the tooltip. */
export const face = (el: HTMLElement, paths: string, label: string) => {
	el.innerHTML = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">${paths}</svg>`;
	el.title = label;
	el.setAttribute("aria-label", label);
	return el;
};
/** The mouse moves the same highlight as the keys and the controller, so only one thing is ever lit. */
export const point = (e: PointerEvent) =>
	e.pointerType === "mouse" && (e.currentTarget as HTMLElement).focus({ preventScroll: true });

const DIFFICULTIES: { value: Difficulty; label: string }[] = [
	{ value: "easy", label: "Easy" },
	{ value: "medium", label: "Medium" },
	{ value: "hard", label: "Hard" },
];
const MEDAL_NAME: Record<Medal, string> = { bronze: "Bronze", silver: "Silver", gold: "Gold" };
const badge = (m?: Medal) => h("em", { class: `medal ${m ?? "none"}` }, m ? MEDAL_NAME[m] : "No medal");
const where = (venue: VenueId, time: TimeOfDay) => `${VENUES[venue].city}, ${time}`;

/** The scenarios, the cup and the nets: everything on the main menu that is not a single match. */
export function modeScreens({ settings: s, set, step, begin, home }: Host) {
	const book = openBook(load<ScenarioBook>("scenarios"));
	let cup = openTournament(load<Tournament>("tournament"));
	const button = (label: string, go: () => void, cls = "") =>
		h("button", { type: "button", class: `btn ${cls}`, onclick: go }, label);
	const difficulty = () => options("Difficulty", DIFFICULTIES, s.difficulty, set("difficulty"));
	const chosen = (venue: VenueId, time: TimeOfDay, title: string, note: string, image = groundView(venue, time)) =>
		h(
			"div",
			{ class: "tile chosen" },
			...image,
			h("span", null, h("small", { class: "where" }, where(venue, time)), h("b", null, title), h("small", null, note)),
		);

	// ---------------------------------------------------------------- scenarios

	const goals = (x: Scenario, got?: Medal) =>
		h(
			"ul",
			{ class: "goals" },
			...MEDALS.map((m) =>
				h(
					"li",
					{ class: got && MEDALS.indexOf(m) <= MEDALS.indexOf(got) ? "got" : "" },
					badge(m),
					h("span", null, goalText(x, m)),
				),
			),
		);

	/** The scores when the player takes over, in the order the sides batted. */
	const scores = (x: Scenario) => {
		const row = (id: TeamId, runs: string, overs: string) =>
			h(
				"div",
				{ class: `team-${id} ${id === x.human ? "you" : ""}` },
				h("i"),
				h("span", null, crest(id), TEAMS[id].name),
				h("small", null, overs),
				h("b", null, runs),
			);
		const { first, now } = x;
		const [one, two] = x.task === "defend" ? [x.human, x.opponent] : [x.opponent, x.human];
		const bowled = `${Math.floor(now.balls / 6)}${now.balls % 6 ? `.${now.balls % 6}` : ""}`;
		return h(
			"div",
			{ class: "scores" },
			row(one, `${first.runs}/${first.wickets}`, `${x.overs} overs`),
			row(
				two,
				now.balls ? `${now.runs}/${now.wickets}` : "",
				now.balls ? `${bowled} of ${x.overs} overs` : "Yet to bat",
			),
		);
	};

	/** Everything about one scenario, and the button that starts it. */
	const details = (x: Scenario): HTMLElement[] => {
		const e = book.entries[x.id];
		return [
			h(
				"div",
				{ class: `tile chosen team-${x.human}` },
				...groundView(x.venue, x.time),
				h(
					"span",
					null,
					h("small", { class: "where" }, where(x.venue, x.time)),
					h("h3", null, x.name),
					h("small", null, `You play as ${TEAMS[x.human].name} against ${TEAMS[x.opponent].name}`),
				),
			),
			h(
				"div",
				{ class: "facts" },
				h("div", null, h("h4", { class: "fixture" }, challenge(x)), h("p", { class: "lede" }, x.brief), scores(x)),
				h(
					"div",
					null,
					h("p", { class: "record" }, e ? `Won ${e.wins} of ${e.tries}` : "Not played yet"),
					goals(x, e?.medal),
				),
			),
			h(
				"div",
				{ class: "go" },
				difficulty(),
				button("Play", () => begin({ mode: "scenario", id: x.id }), "play"),
			),
		];
	};

	/**
	 * The list on the left and the chosen scenario on the right. Focus chooses, so the keys and a controller show each one
	 * as they pass it. The mouse has to click: on its way to the right-hand side it crosses other rows.
	 */
	const scenarios = (at = SCENARIOS[0]?.id, focus = `[data-id="${at}"]`) => {
		const pane = h("section", { class: "detail", "aria-label": "Scenario" });
		let shown: Scenario | undefined;
		const choose = (x: Scenario) => {
			if (x === shown) return;
			shown = x;
			for (const r of rows) r.setAttribute("aria-current", String(r.dataset.id === x.id));
			pane.replaceChildren(...details(x));
		};
		const play = (keys: boolean) => {
			pane.querySelector<HTMLElement>(".play")?.focus({ preventScroll: true });
			// Only a mouse or a finger can scroll the details, so show the rest of them if they don't all fit.
			if (keys) pane.scrollTop = pane.scrollHeight;
		};
		const rows = SCENARIOS.map((x) =>
			h(
				"button",
				{
					type: "button",
					class: `team-${x.human}`,
					"data-id": x.id,
					onfocus: () => {
						choose(x);
						pane.scrollTop = 0;
					},
					onclick: (e: MouseEvent) => {
						choose(x);
						play(e.detail === 0);
					},
					// Play is rarely level with the row, so moving right would miss it.
					onstep: (e: CustomEvent) => {
						if (e.detail !== "right") return;
						e.preventDefault();
						play(true);
					},
				},
				...groundView(x.venue, x.time),
				h("span", null, h("b", null, x.name), h("small", null, `${VENUES[x.venue].city}. ${challenge(x)}`)),
				book.entries[x.id]?.medal && badge(book.entries[x.id]?.medal),
			),
		);
		choose(SCENARIOS.find((x) => x.id === at) ?? (SCENARIOS[0] as Scenario));
		step(
			"Scenarios",
			focus,
			() => home("Scenarios"),
			h("div", { class: "panes" }, h("nav", { class: "picks", "aria-label": "Scenarios" }, ...rows), pane),
		);
		rows.find((r) => r.dataset.id === shown?.id)?.scrollIntoView({ block: "nearest" });
	};

	/** How the one they have just played went. */
	const outcome = (x: Scenario, g: Grade, text: string, best: boolean) =>
		step(
			g.medal ? `${MEDAL_NAME[g.medal]} medal` : g.won ? "Won" : "Lost",
			".play",
			() => scenarios(x.id),
			h(
				"div",
				{ class: "tiles" },
				h(
					"div",
					{ class: "form" },
					h("h3", { class: "fixture" }, text),
					g.simulated && g.won && h("p", { class: "lede" }, "Play every ball yourself to earn a medal."),
					best && h("p", { class: "lede" }, "Your best yet."),
					goals(x, g.medal),
					h(
						"div",
						{ class: "btns" },
						button("Play again", () => begin({ mode: "scenario", id: x.id }), "play"),
						button("All scenarios", () => scenarios(x.id), "quiet play"),
					),
				),
				chosen(x.venue, x.time, x.name, challenge(x)),
			),
		);

	// ---------------------------------------------------------------- the cup

	const store = () => save("tournament", cup);
	const tournament = () => {
		if (!cup) return enterCup();
		if (othersFixture(cup)) return others(cup);
		table(cup);
	};

	/** Whatever the other sides have to play before the player is needed again, a little in each frame. */
	const others = (t: Tournament) => {
		const name = h("h3", { class: "fixture", role: "status" });
		const score = h("p", { class: "lede" }, "Starting");
		step("Other matches", "[data-back]", () => home("Tournament"), h("div", { class: "form" }, name, score));
		const play = simulateOthers(t);
		let entered = t.fixtures.filter((f) => f.result).length;
		const on = () => {
			// They have gone back. The matches so far are kept, and the rest are played next time.
			if (!name.isConnected) return;
			const until = performance.now() + 12;
			let now = play.next();
			while (!now.done && performance.now() < until) now = play.next();
			const done = t.fixtures.filter((f) => f.result).length;
			if (done !== entered) {
				entered = done;
				store();
			}
			if (now.done) return table(t);
			const { fixture: f, match: m } = now.value;
			const title = `${TEAMS[f.sides[0]].name} v ${TEAMS[f.sides[1]].name}`;
			if (name.textContent !== title) name.textContent = title;
			const i = m.current;
			score.textContent = `${TEAMS[i.batting].name} ${i.runs}/${i.wickets} after ${Math.floor(i.balls / 6)}.${i.balls % 6} overs`;
			requestAnimationFrame(on);
		};
		requestAnimationFrame(on);
	};

	const enterCup = () =>
		step(
			"Choose your team",
			`[data-id="${s.team}"]`,
			() => (cup ? table(cup) : home("Tournament")),
			teamPicker(s.team, rules),
		);

	const rules = (human: TeamId) => {
		let size: TournamentSize = 6;
		let overs = Math.min(s.overs, 20);
		step(
			"Championship Cup",
			".play",
			enterCup,
			h(
				"div",
				{ class: "tiles" },
				h(
					"div",
					{ class: "form" },
					h("h3", { class: "fixture" }, crest(human), `You play as ${TEAMS[human].name}`),
					h("p", { class: "lede" }, "Everyone plays everyone once. The top four go through to the semi-finals."),
					options<TournamentSize>(
						"Teams",
						[
							{ value: 4, label: "4" },
							{ value: 6, label: "6" },
						],
						size,
						(v) => {
							size = v;
						},
					),
					options(
						"Overs a side",
						[
							{ value: 2, label: "2" },
							{ value: 5, label: "5" },
							{ value: 10, label: "10" },
							{ value: 20, label: "20 (full T20)" },
						],
						overs,
						(v) => {
							overs = v;
						},
					),
					difficulty(),
					button(
						"Start the cup",
						() => {
							cup = createTournament({ human, size, overs, difficulty: s.difficulty });
							store();
							tournament();
						},
						"play",
					),
				),
				h(
					"div",
					{ class: "tile chosen drawn" },
					art(drawing("cup")),
					h("span", null, h("b", null, "Championship Cup"), h("small", null, "A group, two semi-finals and a final")),
				),
			),
		);
	};

	const STAGE = { group: "Group match", semi: "Semi-final", final: "Final" } as const;
	const side = (t: Tournament, f: Fixture, k: 0 | 1) => {
		const id = f.sides[k];
		const score = f.result?.scores.find((x) => x.team === id);
		const cls = f.result?.winner === id ? "won" : "";
		return h(
			"div",
			{ class: `team-${id} ${cls} ${id === t.human ? "you" : ""}` },
			h("i"),
			h("span", null, crest(id), TEAMS[id].name),
			score && h("b", null, `${score.runs}/${score.wickets}`),
		);
	};
	const slot = (name: string, t: Tournament, f: Fixture | undefined, waiting: [string, string]) =>
		h(
			"section",
			{ class: "tie" },
			h("h4", null, name),
			...(f ? [side(t, f, 0), side(t, f, 1)] : waiting.map((w) => h("div", { class: "tbc" }, h("i"), w))),
		);

	const table = (t: Tournament) => {
		const rows = standings(t);
		const next = playerFixture(t);
		const won = champion(t);
		const groupOver = fixturesOf(t, "semi").length > 0;
		const last = t.fixtures.filter((f) => f.result).at(-1)?.round;
		const shown = t.fixtures.filter((f) => f.stage === "group" && f.round === (groupOver ? undefined : last));
		const [one, two] = fixturesOf(t, "semi");
		const [final] = fixturesOf(t, "final");
		const headline = won
			? won === t.human
				? "You have won the cup"
				: `${TEAMS[won].name} have won the cup`
			: `${next ? STAGE[next.stage] : ""}${next?.stage === "group" ? ` ${next.round + 1} of ${t.teams.length - 1}` : ""}`;
		step(
			"Championship Cup",
			".play",
			() => home("Tournament"),
			h(
				"div",
				{ class: "cup" },
				h(
					"div",
					{ class: "group" },
					h(
						"table",
						{ class: "standings" },
						h(
							"tr",
							null,
							h("th", { colspan: 2 }, "Group"),
							...["Played", "Won", "Lost", "Net run rate", "Points"].map((x) => h("th", null, x)),
						),
						...rows.map((r, k) =>
							h(
								"tr",
								{
									class: `team-${r.team} ${r.team === t.human ? "you" : ""} ${k === QUALIFIERS - 1 && rows.length > QUALIFIERS ? "cut" : ""}`,
								},
								h("td", null, k + 1),
								h("td", null, crest(r.team), TEAMS[r.team].name),
								...[r.played, r.won, r.lost, nrrText(r.nrr)].map((v) => h("td", null, v)),
								h("td", null, h("b", null, r.points)),
							),
						),
					),
					shown.length > 0 &&
						h(
							"div",
							{ class: "results" },
							h("h4", null, `Round ${(last as number) + 1} results`),
							...shown.map((f) => h("section", { class: "tie" }, side(t, f, 0), side(t, f, 1))),
						),
				),
				h(
					"div",
					{ class: "next" },
					h("h3", { class: "fixture" }, headline),
					next &&
						h(
							"div",
							{ class: "tile chosen" },
							...groundView(next.venue, next.time),
							h(
								"span",
								null,
								h("small", { class: "where" }, where(next.venue, next.time)),
								h("b", null, fixture(...next.sides)),
								h("small", null, t.match ? `In progress. ${t.match.summary}` : `${t.overs} overs a side`),
							),
						),
					h(
						"div",
						{ class: "btns" },
						next
							? button(t.match ? "Continue match" : "Play match", () => begin({ mode: "tournament" }), "play")
							: button("New cup", enterCup, "play"),
						next && button("Start again", giveUp, "quiet play"),
					),
					h(
						"div",
						{ class: "bracket" },
						slot("Semi-final 1", t, one, ["1st in the group", "4th in the group"]),
						slot("Semi-final 2", t, two, ["2nd in the group", "3rd in the group"]),
						slot("Final", t, final, ["Winner of semi-final 1", "Winner of semi-final 2"]),
					),
				),
			),
		);
	};
	const giveUp = () =>
		step(
			"Start again?",
			"[data-back]",
			tournament,
			h(
				"div",
				{ class: "form" },
				h("p", { class: "lede" }, "This cup and its results will be gone once a new one starts."),
				h("div", { class: "btns" }, button("Set up a new cup", enterCup, "play")),
			),
		);

	// ---------------------------------------------------------------- nets

	const nets = (enclosed = true, focus = ".play") => {
		const time = s.time ?? VENUES[s.venue].time;
		const preview = () =>
			enclosed
				? chosen(s.venue, time, "Practice nets", "Lane 02 · Projected shot distances", view(picture("nets"), "nets"))
				: chosen(s.venue, time, VENUES[s.venue].name, "An open net in the middle, with no fielders");
		let card = preview();
		step(
			"Practice nets",
			focus,
			() => home("Practice nets"),
			h(
				"div",
				{ class: "tiles" },
				h(
					"div",
					{ class: "form" },
					h("h3", { class: "fixture" }, "One ball after another"),
					h(
						"p",
						{ class: "lede" },
						"Choose the bowler, the ball and the length, and change them whenever you like. Each stroke is timed and measured. Nothing here counts towards your career.",
					),
					h(
						"fieldset",
						null,
						h("legend", null, "Bat for"),
						h(
							"button",
							{ type: "button", class: `change team-${s.team}`, onclick: () => batFor(enclosed) },
							crest(s.team),
							TEAMS[s.team].name,
							h("small", null, "Change"),
						),
					),
					options(
						"Practice area",
						[
							{ value: true, label: "Net lane" },
							{ value: false, label: "Open ground" },
						],
						enclosed,
						(lane) => {
							enclosed = lane;
							const next = preview();
							card.replaceWith(next);
							card = next;
						},
					),
					difficulty(),
					button("Start batting", () => begin({ mode: "nets", enclosed }), "play"),
				),
				card,
			),
		);
	};

	const batFor = (enclosed: boolean) => {
		const back = () => nets(enclosed, ".change");
		step(
			"Who will you bat for?",
			`[data-id="${s.team}"]`,
			back,
			teamPicker(s.team, (id) => {
				if (id === s.opponent) set("opponent")(s.team);
				set("team")(id);
				back();
			}),
		);
	};

	return {
		scenarios: () => scenarios(),
		tournament,
		nets: () => nets(),
		/** Notes for the main menu. */
		medals: () => `${Object.values(book.entries).filter((e) => e.medal).length} of ${SCENARIOS.length}`,
		cup: () => {
			if (!cup) return undefined;
			const won = champion(cup);
			return won ? `Won by ${TEAMS[won].name}` : `In progress as ${TEAMS[cup.human].name}`;
		},
		open: (to: Destination) => {
			if (to.mode === "tournament") return tournament();
			if (to.mode === "nets") return home("Practice nets");
			const x = scenarioById(to.id);
			if (!x) return home();
			return to.grade ? outcome(x, to.grade, to.text ?? "", to.best ?? false) : scenarios(x.id, ".play");
		},
	};
}
