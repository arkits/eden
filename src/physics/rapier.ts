import type RAPIER from "@dimforge/rapier3d-compat";

export type Rapier = typeof RAPIER;
let loaded: Rapier | undefined;
let loading: Promise<Rapier> | undefined;

/** Fetch and start the physics engine. It is a separate download, so the title screen does not wait for it. */
export function loadPhysics(): Promise<Rapier> {
	loading ??= import("@dimforge/rapier3d-compat").then(async ({ default: r }) => {
		await r.init();
		loaded = r;
		return r;
	});
	return loading;
}
/** The engine, once `loadPhysics` has finished. */
export function rapier(): Rapier {
	if (!loaded) throw new Error("Physics used before loadPhysics() finished");
	return loaded;
}
