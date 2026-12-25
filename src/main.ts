import { startTelemetry } from "./telemetry.ts";

startTelemetry();
import("./app.ts").then((m) => m.start());
