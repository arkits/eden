import { TEAMS, type TeamId } from "../data/teams.ts";
import { h } from "./dom.ts";

const marks = import.meta.glob<string>("../../assets/crests/*.svg", { eager: true, query: "?url", import: "default" });

/** The team name already labels the crest for screen readers. */
export function crest(team: TeamId) {
	const src = marks[`../../assets/crests/${team}.svg`];
	return src ? h("img", { class: "crest", src, alt: "" }) : undefined;
}

/** Wrap before the badge so it stays with its team name on narrow screens. */
export function fixture(a: TeamId, b: TeamId) {
	const side = (id: TeamId) => {
		const badge = crest(id);
		return badge ? h("strong", { class: "club-name" }, badge, TEAMS[id].name) : TEAMS[id].name;
	};
	return [side(a), " v ", side(b)];
}
