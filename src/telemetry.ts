import * as Sentry from "@sentry/browser";
import { desktop } from "./platform.ts";

const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

/** Errors, traces and logs. Does nothing without a DSN, so local runs stay quiet. */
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
}
export function report(e: unknown, context: string) {
	console.error(context, e);
	Sentry.captureException(e, { tags: { context } });
}
export const log = (message: string, data?: Record<string, string | number | boolean>) => {
	Sentry.logger?.info(message, data);
};
export const tag = (k: string, v: string) => Sentry.setTag(k, v);
