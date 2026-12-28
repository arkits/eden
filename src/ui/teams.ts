import { type Group, groupOf, LEAGUES, TEAMS, type TeamId } from "../data/teams.ts";
import { crest } from "./crest.ts";
import { h } from "./dom.ts";
import { picture, point } from "./modes.ts";

/** The class that sets how many teams go in a row, so that a whole group shows at once where there is room. */
const size = (n: number) => (n > 10 ? "many" : n > 6 ? "some" : n > 2 ? "few" : "pair");

/**
 * Choosing a side in steps: the competition, then the region if it has them, then the team. The first two are a tree on
 * the left and the teams are on the right. Focus moves through the tree, so the keys and a controller show each group
 * as they pass it. The mouse has to click: on its way to the teams it crosses other rows.
 */
export function teamPicker(start: TeamId, pick: (id: TeamId) => void, exclude?: TeamId): HTMLElement {
	const pane = h("div", { role: "tabpanel" });
	let shown: Group | undefined;
	const enter = () => {
		const tiles = [...pane.querySelectorAll<HTMLElement>(".tile")];
		(tiles.find((e) => e.dataset.id === start) ?? tiles[0])?.focus();
	};
	// Names and captains wrap onto more lines in some tiles than in others.
	const level = () => {
		pane.style.removeProperty("--plate");
		const plates = [...pane.querySelectorAll<HTMLElement>(".tile span")];
		pane.style.setProperty("--plate", `${Math.max(...plates.map((e) => e.getBoundingClientRect().height))}px`);
	};
	new ResizeObserver(level).observe(pane);
	const choose = (g: Group) => {
		if (g === shown) return;
		shown = g;
		for (const [group, row] of rows)
			for (const state of ["aria-current", "aria-selected"]) row.setAttribute(state, String(group === g));
		// Once the list is on the page, bring the row into view if the list is too short for all of them.
		requestAnimationFrame(() => rows.find(([group]) => group === shown)?.[1].scrollIntoView({ block: "nearest" }));
		const teams = g.teams.filter((id) => id !== exclude).map((id) => TEAMS[id]);
		pane.className = `choices ${size(teams.length)}`;
		pane.setAttribute("aria-label", g.name);
		pane.scrollTop = 0;
		pane.replaceChildren(
			...teams.map((t) =>
				h(
					"button",
					{
						type: "button",
						class: `tile team-${t.id}`,
						"data-id": t.id,
						onclick: () => pick(t.id),
						onpointerenter: point,
					},
					h("img", { src: picture(t.id), alt: "" }),
					crest(t.id),
					h("span", null, h("b", null, t.name), h("small", null, `Captain ${t.players.find((p) => p.captain)?.name}`)),
				),
			),
		);
		level();
	};
	const row = (g: Group, cls: string): [Group, HTMLElement] => [
		g,
		h(
			"button",
			{
				type: "button",
				role: "tab",
				class: cls,
				"data-group": g.id,
				onfocus: () => choose(g),
				onclick: (e: MouseEvent) => {
					choose(g);
					// From the keys or a controller, pressing goes on to the teams.
					if (e.detail === 0) enter();
				},
				// The teams are rarely level with the row, so moving right could miss them.
				onstep: (e: CustomEvent) => {
					if (e.detail !== "right") return;
					e.preventDefault();
					enter();
				},
			},
			h("b", null, g.name),
			h("small", null, g.teams.length),
		),
	];
	const rows = LEAGUES.flatMap((l) => [row(l, "league"), ...(l.groups ?? []).map((g) => row(g, "region"))]);
	choose(groupOf(start));
	return h(
		"div",
		{ class: "panes teams" },
		h(
			"div",
			{ class: "picks", role: "tablist", "aria-orientation": "vertical", "aria-label": "Competitions" },
			...rows.map(([, e]) => e),
		),
		pane,
	);
}
