import type { Action, Prompt } from "../game/input.ts";
import { bowling, type Cue, LESSONS, type Lesson } from "../game/lesson.ts";
import { h } from "./dom.ts";
import { Hud } from "./hud.ts";
import { key } from "./prompts.ts";

const TITLE: Record<Lesson, string> = {
	drive: "Hit and run",
	loft: "Aim a lofted shot",
	block: "Protect your wicket",
	bat: "Time a shot",
	bowl: "Set up a delivery",
	release: "Time your release",
};

const INSTRUCTION: Record<Cue, [string, string, ...Prompt[]]> = {
	watch: ["Watch the landing ring", "On Easy it grows and turns green when it’s time to swing.", "ground"],
	hit: ["Hit now", "Keep the ball low so it’s harder to catch.", "ground"],
	watchRun: ["Watch the fielders", "Wait for Safe before calling a run. A boundary scores without running."],
	call: ["Safe · Call a run", "Get both batters to the other end before the fielders break the stumps.", "run"],
	running: ["Watch the throw", "If the throw beats a batter to the stumps, they can be run out."],
	aim: ["Pick a gap", "Aim towards open grass. The arrow under the batter shows your direction.", "aim"],
	lift: ["Aim and loft now", "Hold a direction and loft the ball over the fielders.", "aim", "loft"],
	aimFirst: ["Choose a direction first", "Keep aiming while you press Loft.", "aim", "loft"],
	back: ["Go onto the back foot", "This ball will bounce well short of you. Step back for more time.", "deep"],
	short: ["Watch for green", "A defensive stroke takes the pace off the ball.", "defend"],
	defend: ["Defend now", "Block the ball before it hits your stumps.", "defend"],
	bat: ["Hit on green", "No pause this time. Aim for Good or Perfect timing as the ring grows.", "ground"],
	choose: ["Change the ball", "Choose a different delivery to vary the speed or movement.", "next"],
	move: [
		"Move the landing spot",
		"Move the gold ring. The line shows where the ball should go after it bounces.",
		"aim",
	],
	start: ["Start the run-up", "Watch the white line on the release meter.", "ground"],
	meter: ["Wait for gold", "Releasing in the red risks a no-ball and a free hit.", "ground"],
	gold: ["Release now", "Press again while the white line is inside the gold band.", "ground"],
	bowl: ["Bowl on your own", "Choose your line and start the run-up. This time the meter won’t stop.", "ground"],
	release: ["Release on gold", "Press again as the white line reaches the gold band.", "ground"],
	played: ["Ball in play", "Watch how the fielders react."],
};

const TOUCH: Partial<Record<Prompt, string>> = {
	aim: "Stick",
	ground: "Hit / Bowl",
	loft: "Loft",
	defend: "Defend",
	run: "Run",
	deep: "Back foot",
	next: "Ball menu",
};

export class TutorialHud extends Hud {
	constructor(root: HTMLElement, emit: (a: Action) => void) {
		super(root, emit, "tutorial");
		this.bug.hidden = true;
		root.classList.add("teaching");
		// Clicking a delivery or the camera must leave Space free for the next shot.
		root.addEventListener("click", this.releaseFocus);
	}
	private readonly releaseFocus = (e: MouseEvent) => {
		if (e.target instanceof Element && !e.target.closest(".panel")) e.target.closest("button")?.blur();
	};
	override dispose() {
		this.root.classList.remove("teaching");
		this.root.removeEventListener("click", this.releaseFocus);
		super.dispose();
	}

	lesson?: Lesson;
	override score() {}
	override hints() {}

	/** The guided single only accepts one safe call. */
	override runCue(cue: Parameters<Hud["runCue"]>[0]) {
		super.runCue(this.lesson === "drive" && (cue?.again || cue?.chance === "risky") ? undefined : cue);
	}

	/** Only the footwork lesson needs these buttons during the guided deliveries. */
	override footwork(on: Parameters<Hud["footwork"]>[0]) {
		if (this.lesson === "block" || this.lesson === "bat") super.footwork(on);
	}

	intro(): Promise<"drive" | "bowl" | "leave"> {
		return this.ask("tutorial", (done) =>
			h(
				"div",
				{ class: "card narrow" },
				h("header", null, h("h2", null, "Learn to play")),
				h(
					"div",
					{ class: "body" },
					h(
						"p",
						{ class: "lede" },
						"Outscore your opponent to win. Each side bats for a set number of overs or until it loses ten wickets.",
					),
					h(
						"div",
						{ class: "syllabus" },
						h("b", null, "01–04"),
						h("span", null, "Batting, running and protecting your wicket"),
						h("b", null, "05–06"),
						h("span", null, "Bowling, aim and release"),
					),
					h("p", null, "Practise with pauses, then try at match speed on Easy. This won’t affect your saved match."),
					h(
						"div",
						{ class: "btns" },
						h("button", { class: "btn", onclick: () => done("drive") }, "Start tutorial"),
						h("button", { class: "btn quiet", onclick: () => done("bowl") }, "Bowling only"),
						h("button", { class: "btn quiet", "data-back": "", onclick: () => done("leave") }, "Back"),
					),
				),
			),
		);
	}

	coach(lesson: Lesson, cue: Cue, waiting: boolean) {
		const [title, detail, ...actions] = INSTRUCTION[cue];
		const n = LESSONS.indexOf(lesson) + 1;
		this.announce(`${title}. ${detail}`);
		const prompt = (a: Prompt) =>
			h("span", { class: "instruction-key" }, key(a), TOUCH[a] && h("kbd", { class: "finger" }, TOUCH[a]));
		this.show(
			"coach",
			h(
				"section",
				{ class: `coach ${waiting ? "waiting" : ""}`, "data-cue": cue },
				h(
					"div",
					{ class: "track", "aria-hidden": "true" },
					...LESSONS.map((_, i) => h("i", { class: i < n ? "done" : "" })),
				),
				h(
					"small",
					null,
					`${bowling(lesson) ? "Bowling" : "Batting"}  ·  ${n} / ${LESSONS.length}  ·  ${waiting ? "Paused for you" : TITLE[lesson]}`,
				),
				h("div", { class: "instruction" }, h("b", null, title), ...actions.map(prompt)),
				h("p", null, detail),
			),
		);
	}

	recap(lesson: Lesson, outcome: string, passed: boolean, tip: string): Promise<"next" | "retry" | "leave"> {
		const next = LESSONS[LESSONS.indexOf(lesson) + 1];
		return this.ask("tutorial", (done) => {
			const again = h(
				"button",
				{ class: passed ? "btn quiet" : "btn", onclick: () => done("retry") },
				passed ? "Repeat" : "Try again",
			);
			const advance = h(
				"button",
				{ class: passed ? "btn" : "btn quiet", onclick: () => done("next") },
				!passed ? "Skip lesson" : next ? `Next · ${TITLE[next]}` : "Finish tutorial",
			);
			return h(
				"div",
				{ class: "card narrow" },
				h("header", null, h("h2", null, passed ? (next ? TITLE[lesson] : "Tutorial complete") : "Try that again")),
				h(
					"div",
					{ class: "body" },
					h("p", { class: "outcome" }, outcome),
					h("p", { class: "lede" }, tip),
					passed &&
						lesson === "block" &&
						h(
							"p",
							{ class: "aside" },
							key("step"),
							h("kbd", { class: "finger" }, "‹ ›"),
							"Hold to move across the crease and reach a wide ball.",
						),
					passed &&
						lesson === "drive" &&
						h(
							"p",
							{ class: "aside send-back" },
							key("back"),
							"Send both batters back before halfway if the run looks risky.",
						),
					h(
						"div",
						{ class: "btns" },
						...(passed ? [advance, again] : [again, advance]),
						h("button", { class: "btn quiet", "data-back": "", onclick: () => done("leave") }, "Main menu"),
					),
				),
			);
		});
	}
}
