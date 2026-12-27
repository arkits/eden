import * as Sentry from "@sentry/browser";
import { type Doing, type Note, Watch } from "./killed.ts";
import { desktop } from "./platform.ts";

const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

/** Errors, traces, logs and match metrics. Does nothing without a DSN, so local runs stay quiet. */
export function startTelemetry() {
	// Test runs are not players.
	if (!dsn || new URLSearchParams(location.search).has("auto")) return;
	Sentry.init({
		dsn,
		environment: desktop ? "desktop" : location.hostname === "eden.kindaworks.net" ? "production" : "preview",
		release: __RELEASE__,
		dataCollection: { userInfo: false },
		integrations: [Sentry.browserTracingIntegration()],
		tracesSampleRate: 0.3,
	});
	watchForKills();
}

let watch: Watch | undefined;

/** Report it if the last page was killed, then watch over this one. */
function watchForKills() {
	try {
		// A browser may open the game in a new tab afterwards. The desktop game only reloads after a crash: a note that
		// outlived it would also count everyone who ends it from Steam.
		watch = new Watch(desktop ? sessionStorage : localStorage, __RELEASE__);
	} catch {
		// Storage can be turned off altogether.
		return;
	}
	const w = watch;
	const last = w.killed();
	if (last) {
		const { stage, release, venue, quality, startedAt, seenAt } = last;
		Sentry.captureEvent({
			message: stage === "title" ? "Page was killed at the title" : `Page was killed while ${stage}`,
			level: "fatal",
			// The version that was killed, which may not be the one that has now loaded.
			release,
			tags: { stage, venue, quality },
			contexts: { "killed page": { ...last, secondsAlive: Math.round((seenAt - startedAt) / 1000) } },
		});
	}
	w.show(!document.hidden);
	document.addEventListener("visibilitychange", () => w.show(!document.hidden));
	addEventListener("pagehide", () => w.show(false));
	addEventListener("pageshow", () => w.show(!document.hidden));
	setInterval(() => w.update(), 5000);
}
/** Say what the game is doing now, for the report if the page is killed. */
export const doing = (stage: Doing, facts?: Pick<Note, "venue" | "time" | "quality">) =>
	watch?.update({ stage, ...facts });

export function report(e: unknown, context: string) {
	console.error(context, e);
	Sentry.captureException(e, { tags: { context } });
}
export const log = (message: string, data?: Record<string, string | number | boolean>) => {
	Sentry.logger?.info(message, data);
};
export const tag = (k: string, v: string) => Sentry.setTag(k, v);

/** What a match was, on every metric about it. Has nothing that says who played. */
export interface MatchFacts {
	mode: "play" | "watch" | "scenario" | "tournament";
	/** The side the player picked, or the first one picked when watching. */
	team: string;
	opponent: string;
	venue: string;
	time_of_day: string;
	/** Text, so that Sentry can group by it. */
	overs: string;
	difficulty: string;
}
export type Outcome = "won" | "lost" | "watched" | "left" | "failed";

/** Resumed matches are counted apart, so that `match.started` has each match once. */
export const matchStarted = (facts: MatchFacts, resumed: boolean) =>
	Sentry.metrics.count(resumed ? "match.resumed" : "match.started", 1, { attributes: { ...facts } });

/** `seconds` is time spent playing since the match was started or resumed, without pauses. */
export function matchEnded(facts: MatchFacts, outcome: Outcome, seconds: number) {
	const attributes = { ...facts, outcome };
	Sentry.metrics.count("match.ended", 1, { attributes });
	Sentry.metrics.distribution("match.duration", Math.round(seconds), { unit: "second", attributes });
}
