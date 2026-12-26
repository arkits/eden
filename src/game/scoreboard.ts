import { TEAMS } from "../data/teams.ts";
import { type Match, oversText } from "../sim/rules.ts";
import type { Stage } from "./stage.ts";

/** Paint the big screens at the ground. */
export function drawScreens(stage: Stage, m: Match, banner?: { text: string; color: string; ink: string }) {
	const { ctx: g, canvas: c, texture } = stage.stadium.screen;
	const i = m.current;
	const t = TEAMS[i.batting];
	const W = c.width;
	const H = c.height;
	const font = (px: number, w = 800) => {
		g.font = `${w} ${px}px "Barlow Condensed", sans-serif`;
	};
	g.textBaseline = "alphabetic";
	if (banner) {
		g.fillStyle = banner.color;
		g.fillRect(0, 0, W, H);
		g.fillStyle = "#ffffff1c";
		for (let x = -H; x < W; x += 120) {
			g.beginPath();
			g.moveTo(x, H);
			g.lineTo(x + H * 0.5, 0);
			g.lineTo(x + H * 0.5 + 60, 0);
			g.lineTo(x + 60, H);
			g.fill();
		}
		g.fillStyle = banner.ink;
		g.textAlign = "center";
		const px = banner.text.length > 6 ? 260 : 400;
		font(px);
		const fit = Math.min(1, (W - 100) / g.measureText(banner.text).width);
		font(px * fit);
		g.fillText(banner.text, W / 2, H / 2 + 130 * fit);
	} else {
		g.fillStyle = "#07130d";
		g.fillRect(0, 0, W, H);
		g.fillStyle = t.primary;
		g.fillRect(0, 0, W, 230);
		g.fillStyle = t.secondary;
		g.fillRect(0, 230, W, 14);
		g.fillStyle = "#fff";
		g.textAlign = "left";
		font(150);
		g.fillText(t.code, 50, 168);
		g.textAlign = "right";
		font(210);
		g.fillText(`${i.runs}/${i.wickets}`, W - 50, 188);
		font(74, 700);
		g.textAlign = "left";
		g.fillStyle = "#f4f1e6";
		[m.striker, m.nonStriker].forEach((b, k) => {
			const y = 340 + k * 92;
			g.fillText(`${b.player.short}${k === 0 ? " *" : ""}`, 50, y);
			g.textAlign = "right";
			g.fillText(`${b.runs} (${b.balls})`, 760, y);
			g.textAlign = "left";
		});
		g.fillStyle = "#ffb42e";
		g.fillText(`Overs ${oversText(i.balls)}`, 830, 340);
		const b = m.bowlerCard;
		g.fillStyle = "#a9b8ac";
		if (b) g.fillText(`${b.player.short} ${b.wickets}/${b.runs}`, 830, 432);
		g.fillStyle = "#f4f1e6";
		const need = m.runsNeeded;
		g.fillText(need === undefined ? `Run rate ${m.runRate.toFixed(2)}` : `Need ${need} from ${m.ballsLeft}`, 50, 580);
	}
	texture.needsUpdate = true;
}
