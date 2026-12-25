import { load } from "./platform.ts";
import { startTelemetry } from "./telemetry.ts";

if (load<{ reports?: boolean }>("settings")?.reports !== false) startTelemetry();
import("./app.ts").then((m) => m.start());
