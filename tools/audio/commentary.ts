import { writeFileSync } from "node:fs";
import { ALL_LINES, takes } from "../../src/audio/lines.ts";
import { TEAMS, type TeamId } from "../../src/data/teams.ts";

export function commentaryCatalog() {
	const sections = new Map<string, string[]>();
	let count = 0;
	for (const line of ALL_LINES) {
		const [cue, id] = line.split("_");
		const heading =
			cue === "versus"
				? "Matchups"
				: cue === "intro" || cue === "rivals"
					? "Grounds"
					: Object.hasOwn(TEAMS, id)
						? TEAMS[id as TeamId].name
						: "Match commentary";
		const rows = sections.get(heading) ?? [];
		for (const voice of ["his", "hers"] as const) {
			for (const { file, text } of takes(line, voice)) {
				const name = file.slice("vo/".length);
				rows.push(`- [${name}](../public/audio/${file}) (${voice}) — ${text}`);
				count++;
			}
		}
		sections.set(heading, rows);
	}
	const groups = [...sections].map(([name, rows]) => [`## ${name}`, "", ...rows].join("\n"));
	const content = [
		"# Commentary recordings",
		`${count} recordings across ${ALL_LINES.length} cues. Each link opens the MP3 shipped with the game.`,
		"Run `npm run commentary` after updating [the captions](../src/audio/lines.ts) and [audio files](../public/audio/vo/). The voice keys match the game. A number at the end of a filename identifies the take, with an `f` prefix for `hers`.",
		"Team calls cover batting first (`first`), chasing (`chase`), boundaries (`runs`), lost wickets (`blow`) and wins (`win`). Teams without a named win call use `victory`.",
		"See [scripts awaiting recording](COMMENTARY_SCRIPTS.md) for the next session.",
		...groups,
	].join("\n\n");
	return `${content}\n`;
}

if (import.meta.main) writeFileSync(new URL("../../docs/COMMENTARY.md", import.meta.url), commentaryCatalog());
