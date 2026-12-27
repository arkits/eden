import { load } from "./platform.ts";
import { arrived, shouldReload } from "./stale.ts";
import { report, startTelemetry } from "./telemetry.ts";
import { boot } from "./ui/boot.ts";

if (load<{ reports?: boolean }>("settings")?.reports !== false) startTelemetry();
boot.progress(0.03);
const storage = () => sessionStorage;
import("./app.ts").then(
	(m) => {
		arrived(storage);
		return m.start();
	},
	(e) => {
		if (shouldReload(storage, navigator.onLine)) return location.reload();
		report(e, "The game did not download");
		boot.say("Eden could not be downloaded. Check your connection and reload the page.");
	},
);
