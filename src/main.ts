import { load } from "./platform.ts";
import { report, startTelemetry } from "./telemetry.ts";
import { boot } from "./ui/boot.ts";

if (load<{ reports?: boolean }>("settings")?.reports !== false) startTelemetry();
boot.progress(0.03);
import("./app.ts").then(
	(m) => m.start(),
	(e) => {
		report(e, "The game did not download");
		boot.say("Eden could not be downloaded. Check your connection and reload the page.");
	},
);
