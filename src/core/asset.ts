/**
 * Address of a file in public/ with its content hash attached. Browsers keep models and sounds for a day,
 * and code that meets an older set of animations asks for clips which are not there.
 */
export function asset(path: string): string {
	const hash = __ASSETS__[path];
	return hash ? `${path}?v=${hash}` : path;
}
