import { faceGroups, type Player } from "../data/squad.ts";

type Head = Player["head"];
const shaved: Head[] = ["A", "E", "G"];
const bald = (p: Player) => p.details.includes("bald");

/** Assign both XIs together, independently of batting order or actor creation order. */
export function matchFaces(players: readonly Player[]) {
	const available = new Set<Head>(faceGroups.flat());
	const preferred = new Set(players.map((p) => p.head));
	const faces = new Map<string, Head>();
	const ordered = [...players].sort(
		(a, b) =>
			Number(bald(b)) - Number(bald(a)) ||
			Number(!!b.captain) - Number(!!a.captain) ||
			a.number - b.number ||
			a.id.localeCompare(b.id),
	);
	function give(p: Player, head: Head) {
		faces.set(p.id, head);
		available.delete(head);
	}

	// Reserve every first choice before dealing alternates. A shaved head needs a
	// matching scalp map, so settle these conflicts before the other players.
	for (const p of ordered) {
		if (available.has(p.head)) give(p, p.head);
		else if (bald(p)) {
			const options = shaved.filter((h) => available.has(h));
			const head = options.find((h) => !preferred.has(h)) ?? options[0];
			if (!head) throw new Error(`No shaved head left for ${p.id}`);
			give(p, head);
		}
	}
	for (const p of ordered) {
		if (faces.has(p.id)) continue;
		const group = faceGroups.find((heads) => heads.some((h) => h === p.head));
		const similar = group?.filter((h) => available.has(h));
		if (similar?.length) give(p, similar[p.number % similar.length]);
	}
	// Vary the fallback across players without consuming match randomness.
	for (const p of ordered) {
		if (faces.has(p.id)) continue;
		const head = [...available][p.number % available.size];
		if (!head) throw new Error(`No head left for ${p.id}`);
		give(p, head);
	}
	return faces;
}
