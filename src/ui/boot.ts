/** The start screen. Its markup and styles are in index.html, so that it is up before this code arrives. */
const root = document.querySelector<HTMLElement>("#boot");
const balls = [...(root?.querySelectorAll<HTMLElement>(".over i") ?? [])];
let shown = 0;

export const boot = {
	/** How far along we are, 0-1. An over fills up ball by ball. It never goes backwards. */
	progress(f: number) {
		shown = Math.max(shown, f);
		balls.forEach((b, i) => {
			b.style.setProperty("--f", String(Math.min(1, Math.max(0, shown * balls.length - i))));
		});
		root?.setAttribute("aria-valuenow", String(Math.round(shown * 100)));
	},
	say(text: string) {
		const line = root?.querySelector("span");
		if (line) line.textContent = text;
	},
	/** Fade out to whatever is underneath. */
	done() {
		root?.classList.add("done");
		setTimeout(() => root?.remove(), 800);
	},
	/** Get out of the way at once. */
	remove() {
		root?.remove();
	},
};
