const KEY = "eden.reloaded";

/**
 * Whether to reload the page because the game's code did not arrive. A page from before an update asks for files that the
 * update has replaced, and a fresh page has the new names. Only once in a row: if that does not help, something else is
 * wrong, and the player should be told.
 */
export function shouldReload(storage: () => Storage, online: boolean): boolean {
	// Offline, the browser's own error page would take the place of ours.
	if (!online) return false;
	try {
		const s = storage();
		if (s.getItem(KEY)) {
			s.removeItem(KEY);
			return false;
		}
		s.setItem(KEY, "1");
		// Without a note of it, this would go on for ever.
		return s.getItem(KEY) !== null;
	} catch {
		return false;
	}
}

/** The code arrived, so the next page that goes stale may be reloaded too. */
export function arrived(storage: () => Storage) {
	try {
		storage().removeItem(KEY);
	} catch {
		// Storage can be turned off altogether.
	}
}
