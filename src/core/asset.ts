const ASSETS = __ASSETS__;
/** Whether there is such a model or sound. */
export const has = (path: string) => path in ASSETS;
/** Where a phone finds a packed picture. */
export const small = (path: string) => {
	const copy = path.replace(/\.ktx2$/, ".small.ktx2");
	return has(copy) ? copy : path;
};
/** Whether this kind of device ever asks for a file: phones have copies of the packed pictures to themselves. */
export const needed = (path: string, phone: boolean) => (phone ? small(path) === path : !path.endsWith(".small.ktx2"));

/**
 * Address of a file in public/ with its content hash attached. Browsers keep models and sounds for a day,
 * and code that meets an older set of animations asks for clips which are not there.
 */
export function asset(path: string): string {
	const hash = ASSETS[path];
	return hash ? `${path}?v=${hash}` : path;
}
