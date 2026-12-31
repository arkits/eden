import "@fontsource/barlow-condensed/latin-500.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/barlow-condensed/latin-800.css";
import "@fontsource/barlow-condensed/latin-800-italic.css";
import "./ui/style.css";
import * as THREE from "three";
import { AudioDesk } from "./audio/audio.ts";
import { linesFor } from "./audio/lines.ts";
import { clamp } from "./core/math.ts";
import { defaultOpponent, type Sides, TEAMS, type TeamId } from "./data/teams.ts";
import { type TimeOfDay, VENUES, type VenueId } from "./data/venues.ts";
import { Abandoned } from "./game/clock.ts";
import { Director, type MatchOptions } from "./game/director.ts";
import { Input } from "./game/input.ts";
import { Nets } from "./game/nets.ts";
import { isScene } from "./game/opening.ts";
import { firstScene, readScene, type SceneDoc } from "./game/scene.ts";
import { Stage } from "./game/stage.ts";
import { Tutorial } from "./game/tutorial.ts";
import { keepOffline, reachable } from "./offline.ts";
import { desktop, load, save } from "./platform.ts";
import { Career } from "./profile.ts";
import { Loader } from "./render/assets.ts";
import { detectQuality, QUALITY, type QualityName } from "./render/quality.ts";
import type { Difficulty } from "./sim/ai.ts";
import type { Match, MatchResult } from "./sim/rules.ts";
import { restoreMatch, type SavedMatch, saveMatch } from "./sim/savegame.ts";
import { buildScenario, enter, gradeScenario, openBook, type ScenarioBook, scenarioById } from "./sim/scenarios.ts";
import { enterResult, openTournament, playerFixture, summarise, type Tournament } from "./sim/tournament.ts";
import { doing, log, type MatchFacts, matchEnded, matchStarted, type Outcome, report, tag } from "./telemetry.ts";
import { boot } from "./ui/boot.ts";
import { h } from "./ui/dom.ts";
import { fullButton, onFullChoice } from "./ui/fullscreen.ts";
import { Hud } from "./ui/hud.ts";
import { type Destination, picture } from "./ui/modes.ts";
import { Monitor } from "./ui/monitor.ts";
import { moveMenu } from "./ui/nav.ts";
import { NetsHud } from "./ui/nets.ts";
import { PhotoMode } from "./ui/photo.ts";
import { usePrompts } from "./ui/prompts.ts";
import { loadSettings, MAP_SCALE, type Settings, saveSettings, settingsScreen } from "./ui/settings.ts";
import { playSideways } from "./ui/sideways.ts";
import { howTo, titleScreen } from "./ui/title.ts";
import { touchControls } from "./ui/touch.ts";
import { TutorialHud } from "./ui/tutorial.ts";

const q = new URLSearchParams(location.search);
/** Test hooks: ?turbo=20 runs that many steps per frame without drawing most of them. */
const turbo = Number(q.get("turbo") ?? 0);
/** What search results show, which is more than fits on a window of its own. */
const TITLE = desktop ? "Eden Cricket Sim" : document.title;
/** Tells the browser scripts in `tools` how far the game has got. The title is for the player. */
const phase = (to: "title" | "ready" | "finished") => {
	document.documentElement.dataset.phase = to;
};

/** A match that is part of something else, with everything about it settled before it starts. */
interface Occasion {
	mode: "scenario" | "tournament";
	sides: Sides;
	human: TeamId;
	venue: VenueId;
	time: TimeOfDay;
	overs: number;
	difficulty: Difficulty;
	/** Start from here instead of with the toss. */
	resume?: MatchOptions["resume"];
	/** Given a save after every ball, so that the match can be left and picked up again. Nothing once it has a result. */
	keep?(saved?: SavedMatch): void;
	finished(m: Match, result: MatchResult, played: number): void;
}

class App {
	private readonly ui = document.querySelector("#ui") as HTMLElement;
	private readonly host = document.querySelector("#stage") as HTMLElement;
	private readonly renderer: THREE.WebGLRenderer;
	private readonly monitor: Monitor;
	private readonly input = new Input();
	private readonly audio = new AudioDesk();
	private readonly settings: Settings = loadSettings();
	private stage?: Stage;
	private stageKey = "";
	private director?: Director;
	private photo?: PhotoMode;
	private busy = false;
	private last = performance.now();
	private readonly auto: QualityName;
	/** Short of memory, so it gets smaller pictures whatever the quality is set to. */
	private get phone() {
		return QUALITY[this.auto].shrink > 1;
	}
	private readonly career = new Career();
	private atTitle = false;
	/** A ground has loaded since the game opened. */
	private started = false;
	/** The last choices that loaded. */
	private loaded?: Pick<Settings, "venue" | "time" | "team" | "opponent">;

	constructor() {
		const canvas = document.querySelector("#view") as HTMLCanvasElement;
		this.renderer = new THREE.WebGLRenderer({
			canvas,
			antialias: false,
			powerPreference: "high-performance",
			stencil: false,
		});
		this.monitor = new Monitor(this.renderer);
		this.auto = detectQuality(this.renderer.getContext());
		canvas.addEventListener("webglcontextlost", (e) => {
			e.preventDefault();
			this.fail("The graphics driver stopped responding.", new Error("WebGL context lost"));
		});
		this.audio.levels = this.settings.levels;
		const wake = () => {
			this.audio.unlock();
			if (this.atTitle) void this.audio.music("theme", true);
		};
		addEventListener("pointerdown", wake);
		addEventListener("keydown", wake);
		document.addEventListener("visibilitychange", () => {
			this.audio.suspend(document.hidden);
			this.monitor.restart();
			if (document.hidden) void this.pause();
		});
		usePrompts(this.input);
		this.input.menu = (move) => moveMenu(this.ui, move);
		this.audio.onLine = (text, seconds) => this.settings.captions && this.hud?.caption(text, seconds + 0.4);
		this.career.onEarned = (a) => {
			desktop?.unlock(a.id);
			// Steam shows its own pop-up.
			if (!desktop?.steam) this.hud?.award(a);
		};
		this.apply();
		onFullChoice((on) => {
			this.settings.fullscreen = on;
			save("settings", this.settings);
		});
		if (this.input.touch)
			playSideways(
				() => this.settings.fullscreen,
				() => void this.pause(),
			);
		if (!desktop) return;
		wake();
		desktop.onOverlay((open) => open && void this.pause());
		desktop.onFullscreen((on) => {
			this.settings.fullscreen = on;
			save("settings", this.settings);
		});
		if (!q.has("auto")) addEventListener("blur", () => void this.pause());
		// Anything earned while Steam was offline.
		for (const id of Object.keys(this.career.profile.earned)) desktop.unlock(id);
	}

	/** Put the current settings into effect. */
	private readonly apply = () => {
		const s = this.settings;
		this.audio.muted = !s.sound;
		this.audio.applyLevels();
		this.input.bind(s.bindings);
		this.input.rumbleOn = s.rumble;
		document.documentElement.style.setProperty("--scale", String(s.uiScale));
		document.documentElement.classList.toggle("calm", !s.flashes);
		this.stage?.comfort(s.flashes, s.fps);
		if (this.atTitle) this.backdrop();
		document.documentElement.style.setProperty("--map", String(MAP_SCALE[s.mapSize] ?? 1));
		this.director?.assist(s);
		this.monitor.show(s.monitor);
	};

	async run() {
		requestAnimationFrame(this.frame);
		await document.fonts.load('800 40px "Barlow Condensed"');
		await document.fonts.load('italic 800 40px "Barlow Condensed"');
		await document.fonts.load('600 40px "Barlow Condensed"');
		boot.say("Loading");
		const auto = q.get("auto");
		if (auto) {
			// Straight into a match, e.g. ?auto=watch&team=eng&opponent=aus&bat=eng&venue=lords
			const requested = auto === "watch" ? (q.get("team") ?? "ind") : auto;
			const team = Object.hasOwn(TEAMS, requested) ? (requested as TeamId) : "ind";
			const opponent = q.get("opponent");
			Object.assign(this.settings, {
				team,
				spectate: auto === "watch",
				opponent: opponent && opponent !== team && Object.hasOwn(TEAMS, opponent) ? opponent : defaultOpponent(team),
				overs: Number(q.get("overs") ?? 2),
				venue: q.get("venue") ?? "marine",
				time: q.get("time") === "day" || q.get("time") === "night" ? q.get("time") : undefined,
			});
			if (q.get("q")) this.settings.quality = q.get("q") as QualityName;
			await this.playMatch(q.get("bat") as TeamId | null);
			phase("finished");
			return;
		}
		// A link straight to it, which is also how tools/scene.mjs gets there.
		if (q.has("photo")) await this.takePhotos();
		let back: Destination | undefined;
		for (;;) {
			// Between matches of a cup or goes at a scenario, stay at the ground they are already at.
			if (!back || !this.stage)
				await this.prepare(this.settings.venue, [this.settings.team, this.settings.opponent], this.settings.time);
			this.idleCamera();
			this.atTitle = true;
			this.backdrop();
			doing("title");
			void this.audio.music("theme", true);
			desktop?.presence("#Status_Menu");
			const hooks = { input: this.input, apply: this.apply };
			const chosen = titleScreen(this.ui, this.settings, this.career, hooks, back);
			document.title = TITLE;
			phase("title");
			void keepOffline(this.phone);
			const start = await chosen;
			this.atTitle = false;
			this.stage?.world.wires();
			this.audio.unlock();
			back = undefined;
			if (start.mode === "scenario") back = await this.playScenario(start.id);
			else if (start.mode === "tournament") back = await this.playFixture();
			else if (start.mode === "tutorial") await this.playTutorial();
			else if (start.mode === "nets") back = await this.playNets(start.enclosed);
			else if (start.mode === "photo") await this.takePhotos();
			else await this.playMatch(undefined, start.from);
		}
	}

	private async playScenario(id: string): Promise<Destination> {
		const s = scenarioById(id);
		if (!s) return { mode: "scenario", id };
		let back: Destination = { mode: "scenario", id };
		await this.playMatch(undefined, undefined, {
			...s,
			mode: "scenario",
			sides: [s.human, s.opponent],
			difficulty: this.settings.difficulty,
			resume: buildScenario(s),
			finished: (m, result, played) => {
				const grade = gradeScenario(s, m, played);
				const book = openBook(load<ScenarioBook>("scenarios"));
				const best = enter(book, id, grade);
				save("scenarios", book);
				back = { mode: "scenario", id, grade, text: result.text, best };
			},
		});
		return back;
	}

	/** The player's next match in the cup. */
	private async playFixture(): Promise<Destination> {
		const cup = openTournament(load<Tournament>("tournament"));
		const f = cup && playerFixture(cup);
		if (!cup || !f) return { mode: "tournament" };
		const resume = cup.match && restoreMatch(cup.match);
		if (cup.match && !resume) report(new Error("Saved cup match could not be restored"), "Restore");
		const { human, overs, difficulty } = cup;
		await this.playMatch(undefined, undefined, {
			mode: "tournament",
			sides: f.sides,
			human,
			overs,
			difficulty,
			venue: f.venue,
			time: f.time,
			resume,
			keep: (saved) => {
				// Hold on to the last one until the result is written down.
				if (!saved) return;
				cup.match = saved;
				save("tournament", cup);
			},
			finished: (m) => {
				enterResult(cup, f.id, summarise(m));
				save("tournament", cup);
			},
		});
		return { mode: "tournament" };
	}

	private async playTutorial() {
		const { team, opponent, venue, time } = this.settings;
		const sides: Sides = [team, opponent];
		await this.prepare(venue, sides, time);
		const hud = new TutorialHud(this.ui, (a) => this.input.emit(a));
		hud.tool(fullButton());
		void this.audio.preload([]);
		void this.audio.enterGround();
		const untouch = this.input.touch ? touchControls(this.ui, this.input) : undefined;
		const tutorial = new Tutorial(this.stage as Stage, hud, this.audio, this.input, venue, sides);
		doing("playing");
		await this.perform(tutorial, hud, untouch);
	}

	/** Batting practice, until the player has had enough. */
	private async playNets(enclosed: boolean): Promise<Destination> {
		const { team: human, opponent, venue, time = VENUES[venue].time, difficulty, autoRun } = this.settings;
		const sides: Sides = [human, opponent];
		await this.prepare(venue, sides, time);
		const hud = new NetsHud(this.ui, (a) => this.input.emit(a));
		hud.tool(fullButton());
		void this.audio.preload([]);
		void this.audio.enterGround(enclosed);
		const untouch = this.input.touch ? touchControls(this.ui, this.input) : undefined;
		const options = { venue, difficulty, human, autoRun };
		const nets = new Nets(this.stage as Stage, hud, this.audio, this.input, options, sides);
		doing("playing");
		log("Nets started", { venue, team: human, difficulty });
		if (enclosed) nets.stage.setNets(true);
		try {
			await this.perform(nets, hud, untouch);
		} finally {
			if (enclosed) {
				nets.stage.holdBall();
				nets.stage.setNets(false);
			}
		}
		return { mode: "nets" };
	}

	/** Photo mode, with the scene the player left there last. Moving to another ground builds it all again. */
	private async takePhotos() {
		const { venue, time = VENUES[venue].time, team, opponent } = this.settings;
		let scene: SceneDoc | undefined = firstScene(venue, time, [team, opponent]);
		const kept = load<SceneDoc>("scene");
		try {
			if (kept) scene = readScene(JSON.stringify(kept));
		} catch (e) {
			report(e, "Saved scene could not be opened");
		}
		void this.audio.music(undefined);
		doing("playing");
		while (scene) {
			await this.prepare(scene.venue, scene.sides, scene.time);
			const photo = new PhotoMode(this.ui, this.stage as Stage, scene);
			this.photo = photo;
			if (q.has("debug")) Object.assign(window, { eden: { photo, stage: this.stage, THREE } });
			phase("ready");
			try {
				scene = await photo.done;
			} finally {
				this.photo = undefined;
				photo.dispose();
			}
			if (scene) save("scene", scene);
		}
	}

	/** Load the ground if it is not the one already standing. */
	private async prepare(venue: VenueId, sides: Sides, time = VENUES[venue].time) {
		const quality = this.settings.quality === "auto" ? this.auto : this.settings.quality;
		const key = `${venue}:${time}:${quality}:${[...sides].sort().join(":")}`;
		if (this.stage && this.stageKey === key) return;
		const screen = this.started ? this.travel(venue, time) : boot;
		this.stage?.dispose();
		this.stage = undefined;
		const t = performance.now();
		// A phone cannot hold the full pictures, whatever it is set to.
		const loader = new Loader(this.renderer, Math.max(QUALITY[quality].shrink, QUALITY[this.auto].shrink), this.phone);
		loader.onProgress = (f) => screen.progress(0.06 + f * 0.84);
		tag("venue", venue);
		tag("quality", quality);
		doing("loading", { venue, time, quality });
		let stage: Stage;
		try {
			stage = await Stage.load(this.host, this.renderer, venue, QUALITY[quality], loader, sides, time);
			stage.setFielding(sides[1]);
			await stage.warmUp(sides[0]);
		} catch (e) {
			// The title screen opens on these choices, so keeping ones that cannot load would shut the player out.
			if (this.loaded) saveSettings(Object.assign(this.settings, this.loaded));
			if (await reachable()) this.fail("The ground could not be loaded.", e);
			else
				this.fail(
					"You are offline, and this ground or one of these teams has not been downloaded yet.",
					e,
					"Reload to go back to the last match you set up, or connect to the internet to play this one.",
				);
			throw e;
		}
		screen.progress(1);
		this.started = true;
		this.stage = stage;
		this.stageKey = key;
		// Loading holds up frames, and that says nothing about how the match runs.
		this.monitor.restart();
		this.loaded = { venue, time, team: sides[0], opponent: sides[1] };
		this.apply();
		log("Stadium ready", { venue, quality, seconds: Math.round((performance.now() - t) / 100) / 10 });
		screen.done();
	}

	/** Shown on the way to a different ground. The first one of all loads behind the start screen. */
	private travel(venue: VenueId, time: TimeOfDay) {
		const { name, city, blurb } = VENUES[venue];
		const el = h(
			"div",
			{ class: "loading", role: "status" },
			// The drawing of the ground comes in from the left as the real one loads.
			h("img", { class: "drawing", src: picture(`lines/${venue}`), alt: "" }),
			h("p", { class: "where" }, `${city}, ${time}`),
			h("h2", null, name),
			h("p", { class: "lede" }, blurb),
			h("div", { class: "bar" }, h("i")),
		);
		this.ui.append(el);
		return {
			progress(f: number) {
				el.style.setProperty("--done", String(f));
			},
			done() {
				el.classList.add("done");
				setTimeout(() => el.remove(), 700);
			},
		};
	}

	/** The ground behind the main menu, drawn in lines. */
	private backdrop() {
		const still = !this.settings.flashes || matchMedia("(prefers-reduced-motion: reduce)").matches;
		const { stage } = this;
		stage?.world.wires([stage.stadium.group, stage.field.group], !still);
	}

	private idleCamera() {
		const stage = this.stage as Stage;
		stage.setEnd(false);
		// Whoever is at the ground, which after a cup match need not be the sides last picked for a single one.
		stage.setFielding(this.loaded?.opponent ?? this.settings.opponent);
		stage.ballHolder = undefined;
		stage.ball.object.visible = false;
		stage.mood = 0.3;
		stage.fieldingSide.forEach((a, i) => {
			const r = 9 + (i % 4) * 6;
			a.place(Math.sin(i * 2.4) * r - 6, Math.cos(i * 2.4) * r, i);
			a.play(i % 3 ? "idle" : "ready", { fade: 0 });
		});
		const b = stage.stadium.info.cameras.beauty;
		const [p, l] = b;
		stage.camera.cut((t) => {
			const a = t * 0.02;
			const x = p[0] * Math.cos(a) - p[2] * Math.sin(a);
			const z = p[0] * Math.sin(a) + p[2] * Math.cos(a);
			return {
				pos: new THREE.Vector3(x * 0.92, p[1] * 0.8, z * 0.92),
				look: new THREE.Vector3(l[0], l[1] + 2, l[2]),
				fov: 50,
				stiff: 1e5,
			};
		});
	}

	private async playMatch(forced?: TeamId | null, from?: SavedMatch, event?: Occasion) {
		const restored = from && restoreMatch(from);
		if (from && !restored) {
			save("match", undefined);
			report(new Error("Saved match could not be restored"), "Restore");
		}
		const back = restored ? from : undefined;
		const s = this.settings;
		const { overs, venue, difficulty, time = VENUES[venue].time } = event ?? back ?? s;
		const resume = event?.resume ?? restored;
		const sides: Sides = resume?.match.sides ?? event?.sides ?? [s.team, s.opponent];
		await this.prepare(venue, sides, time);
		const stage = this.stage as Stage;
		const human = event ? event.human : back ? back.human : s.spectate ? undefined : s.team;
		const hud = new Hud(this.ui, (a) => this.input.emit(a), event?.mode === "scenario" ? "challenge" : "match", sides);
		hud.tool(fullButton());
		hud.visible(false);
		void this.audio.preload(linesFor(venue, sides));
		void this.audio.enterGround();
		const untouch = this.input.touch && human ? touchControls(this.ui, this.input) : undefined;

		// The toss.
		let first = forced && sides.includes(forced) ? forced : sides[Math.random() < 0.5 ? 0 : 1];
		if (!resume && !forced && human) {
			const other = sides[0] === human ? sides[1] : sides[0];
			if (Math.random() < 0.5) first = (await hud.toss()) === "bat" ? human : other;
			else first = Math.random() < 0.55 ? human : other;
		}
		const seed = q.get("seed");
		const test = q.has("auto") && !q.has("career");
		// A scenario starts with runs the player did not make, so it has medals of its own and stays out of the career.
		const counts = event?.mode !== "scenario";
		const keep = event ? event.keep : (saved?: SavedMatch) => save("match", saved);
		this.career.newMatch();
		const director = new Director(
			stage,
			hud,
			this.audio,
			this.input,
			{
				overs,
				venue,
				difficulty,
				human,
				autoRun: s.autoRun,
				seed: seed ? Number(seed) : undefined,
				// For a look at particular shots, e.g. ?auto=watch&opening=crowd,practice
				opening: q.get("opening")?.split(",").filter(isScene),
				resume,
				leave: event && "Continue",
				watch: test
					? undefined
					: {
							ball: (b, m, reviews) => {
								if (b && counts) this.career.ball(b);
								const saved = saveMatch(m, {
									venue,
									time,
									difficulty,
									human,
									reviews,
									analytics: director.analytics.toJSON(),
								});
								keep?.(m.result ? undefined : saved);
								desktop?.presence("#Status_Match", { score: saved.summary, ground: VENUES[venue].name });
							},
							review: (won) => won && counts && this.career.reviewWon(),
							finished: (m, r, played) => {
								if (event) event.finished(m, r, played);
								else save("match", undefined);
								// Counted here, since leaving during the celebrations is not leaving early.
								this.endMatch?.(!human ? "watched" : r.winner === human ? "won" : "lost");
								if (!human || !counts) return;
								this.career.finished(m, r, { human, venue, difficulty, played });
								const { wins, runs, wickets } = this.career.profile.totals;
								desktop?.stats({ WINS: wins, RUNS: runs, WICKETS: wickets });
							},
						},
			},
			first === sides[0] ? sides : [sides[1], sides[0]],
		); // prettier-ignore
		const team = human ?? sides[0];
		const facts: MatchFacts = {
			mode: event?.mode ?? (human ? "play" : "watch"),
			team,
			opponent: sides[0] === team ? sides[1] : sides[0],
			venue,
			time_of_day: time,
			overs: String(overs),
			difficulty,
		};
		this.endMatch = (outcome) => {
			this.endMatch = undefined;
			matchEnded(facts, outcome, director.clock.real);
		};
		matchStarted(facts, counts && !!resume);
		doing("playing");
		log("Match started", { overs, venue, team: human ?? "watch", difficulty, resumed: !!resume });
		await this.perform(director, hud, untouch);
	}

	/** Run what has been set up until it is over or the player leaves, then clear it all away. */
	private async perform(director: Director, hud: Hud, untouch?: () => void) {
		this.director = director;
		director.onPause = () => this.pause(hud);
		director.onLost = (e) => report(e, "Replay could not be opened");
		this.hud = hud;
		const { stage } = director;
		if (q.has("debug") || q.has("auto"))
			Object.assign(window, { eden: { director, stage, hud, input: this.input, THREE } });
		const [first, second] = director.match.sides;
		document.title = `${TEAMS[first].name} v ${TEAMS[second].name} | Eden`;
		phase("ready");
		let failure: unknown;
		try {
			const r = await director.run();
			log("Match finished", { result: r.text });
		} catch (e) {
			if (e instanceof Abandoned) this.endMatch?.("left");
			else {
				director.abandon();
				failure = e;
			}
		} finally {
			this.director = undefined;
			this.hud = undefined;
			hud.dispose();
			untouch?.();
			this.audio.leaveGround();
			void this.audio.music(undefined);
			stage.replayAt = undefined;
			stage.forget();
			stage.guides.hideAll();
		}
		if (failure) {
			// Only now: putting the match graphics away clears everything on screen.
			this.fail("The match hit a problem and had to stop.", failure);
			throw failure;
		}
	}
	private hud?: Hud;
	/** Reports how the match in play ended. Only the first call counts. */
	private endMatch?: (outcome: Outcome) => void;

	private async pause(hud = this.hud) {
		const d = this.director;
		if (!d || !hud || d.clock.paused) return;
		// A panel that is already open is a pause in itself, unless it is the review, which is against the clock.
		const open = document.querySelector<HTMLElement>(".panel");
		if (open && !open.querySelector(".review")) return;
		d.clock.paused = true;
		for (;;) {
			const a = await hud.pause(d.replayable);
			if (a === "replay") {
				await d.review();
				continue;
			}
			if (a === "card") {
				await hud.scorecard(d.match, { button: "Back" });
				continue;
			}
			if (a === "settings") {
				await settingsScreen(this.ui, this.settings, { input: this.input, apply: this.apply, inMatch: true });
				continue;
			}
			if (a === "help") {
				await howTo(this.ui);
				continue;
			}
			d.clock.paused = false;
			if (a === "innings" || a === "over") d.simulateTo(a);
			if (a === "quit") d.abandon();
			if (a === "resume" && open) hud.reopen(open);
			return;
		}
	}

	private fail(
		message: string,
		e: unknown,
		advice = "Reload to start again. If it happens twice, choose a lower graphics setting.",
	) {
		report(e, message);
		this.endMatch?.("failed");
		boot.remove();
		this.ui.append(
			h(
				"div",
				{ class: "panel", role: "alertdialog" },
				h(
					"div",
					{ class: "card narrow" },
					h("header", null, h("h2", null, "Bad light stopped play")),
					h(
						"div",
						{ class: "body" },
						h("p", { class: "lede" }, `${message} ${advice}`),
						h("div", { class: "btns" }, h("button", { class: "btn", onclick: () => location.reload() }, "Reload")),
					),
				),
			),
		);
	}

	/** `now` is when the frame began. The time by the clock varies with what else ran before this, and so would every movement. */
	private readonly frame = async (now: number) => {
		requestAnimationFrame(this.frame);
		if (this.busy || document.hidden) return;
		const { fps } = this.settings;
		if (fps && !turbo && now - this.last < 1000 / fps - 3) return;
		this.input.poll(now);
		const interval = now - this.last;
		const dt = clamp(interval / 1000, 0, 0.25);
		this.last = now;
		const { stage } = this;
		if (!stage) return;
		this.busy = true;
		this.monitor.begin(interval);
		try {
			const d = this.director;
			if (d && turbo) {
				for (let i = 0; i < turbo && this.director === d; i++) {
					d.tick(1 / 60, i === turbo - 1);
					// Let the match script react between steps.
					for (let k = 0; k < 6; k++) await Promise.resolve();
				}
			} else if (d) d.tick(dt);
			else if (this.photo) {
				this.photo.tick(dt);
				this.audio.update(dt, 0.2);
			} else {
				stage.update(dt, dt);
				stage.render(dt, dt);
				this.audio.update(dt, 0.2);
			}
		} catch (e) {
			this.stage = undefined;
			this.fail("Drawing the match failed.", e);
		} finally {
			this.monitor.end(this.stage?.world, fps || 60);
			this.busy = false;
		}
	};
}

export function start() {
	const canvas = document.createElement("canvas");
	// Models are packed with a WebAssembly codec. Some locked-down browsers turn that off.
	const missing = !canvas.getContext("webgl2") ? "WebGL 2" : typeof WebAssembly !== "object" ? "WebAssembly" : "";
	if (missing) {
		boot.remove();
		document
			.querySelector("#ui")
			?.append(
				h(
					"div",
					{ class: "panel" },
					h(
						"div",
						{ class: "card narrow" },
						h("header", null, h("h2", null, `Eden needs ${missing}`)),
						h(
							"div",
							{ class: "body" },
							h(
								"p",
								{ class: "lede" },
								"This browser or device cannot draw the game. Try a current version of Chrome, Edge, Firefox or Safari with hardware acceleration on and any lockdown mode off.",
							),
						),
					),
				),
			);
		return;
	}
	new App().run().catch((e) => report(e, "App stopped"));
}
