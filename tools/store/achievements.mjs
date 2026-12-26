// Draws the achievement icons: 256 px PNGs for the game, plus everything Steamworks
// imports: JPG pairs named the way it expects, and the two achievement tables.
// node tools/store/achievements.mjs
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const CREAM = "#fdf3dc";
const GOLD = "#ffb52e";
const RED = "#d8262b";
const BLUE = "#1d4fd8";
const GREEN = "#17935b";

const ball = (x, y, r, tilt = -20) => `<g transform="translate(${x} ${y}) rotate(${tilt}) scale(${r / 22})">
	<circle r="22" fill="url(#ball)"/>
	<g fill="none" stroke="#ffe9d6" stroke-linecap="round" stroke-width="1.7"><path d="M-9-19.500c8 11 8 28 0 39M-3.500-21.500c8 12.500 8 30.500 0 43"/><path stroke-dasharray="2.200 2.600" stroke-width="3" d="M-6.200-20.500c8 11.700 8 29.300 0 41"/></g></g>`;
const bat = (x, y, s, a, f = CREAM) => `<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})">
	<path fill="${f}" d="M-11-6q0-12 7-14h8q7 2 7 14V56q0 8-11 8T-11 56z"/><path fill="${GOLD}" d="M-11 14h22v9h-22z"/><path fill="${RED}" d="M-4-58q4-4 8 0v39h-8z"/></g>`;
const stumps = (x, y, s = 1, o = {}) => {
	const { fallen = false, f = CREAM } = o;
	const post = (dx, a = 0) =>
		`<rect x="${dx - 4}" y="-70" width="8" height="76" rx="3" fill="${f}" transform="rotate(${a} ${dx} 6)"/>`;
	return `<g transform="translate(${x} ${y}) scale(${s})">${fallen ? post(-20, -16) + post(0, 5) + post(20, 24) : post(-20) + post(0) + post(20)}
	${fallen ? `<rect x="-44" y="-96" width="24" height="7" rx="3" fill="${GOLD}" transform="rotate(-32 -32 -92)"/><rect x="24" y="-100" width="24" height="7" rx="3" fill="${GOLD}" transform="rotate(28 36 -96)"/>` : `<rect x="-24" y="-78" width="23" height="7" rx="3" fill="${GOLD}"/><rect x="1" y="-78" width="23" height="7" rx="3" fill="${GOLD}"/>`}</g>`;
};
const text = (t, x, y, size, f = CREAM, anchor = "middle") =>
	`<text x="${x}" y="${y}" font-size="${size}" fill="${f}" text-anchor="${anchor}" font-weight="800">${t}</text>`;
const streak = (x1, y1, x2, y2, w = 12, f = GOLD) =>
	`<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${f}" stroke-width="${w}" stroke-linecap="round" opacity=".85"/>`;
const stand = `<path fill="#0f3d2a" d="M0 196q128-46 256 0v60H0z"/><path fill="none" stroke="#1d6a48" stroke-width="5" d="M0 214q128-46 256 0M0 234q128-46 256 0"/>`;
const cup = (x, y, s, f = GOLD) => `<g transform="translate(${x} ${y}) scale(${s})" fill="${f}">
	<path d="M-34-50h68v26q0 40-34 40t-34-40z"/><path fill="none" stroke="${f}" stroke-width="9" d="M-34-40h-18q0 36 26 38M34-40h18q0 36-26 38"/><path d="M-7 12h14v22H-7z"/><rect x="-28" y="32" width="56" height="14" rx="3"/></g>`;
const shirt = (x, y, s, f, t) =>
	`<g transform="translate(${x} ${y}) scale(${s})"><path fill="${f}" d="M-18-44q18 14 36 0l32 14-12 30-14-5v50h-48V-5l-14 5-12-30z"/><path fill="none" stroke="${CREAM}" stroke-width="5" d="M-18-44q18 14 36 0"/>${text(t, 0, 28, 38)}</g>`;

const ART = {
	FIRST_SIX: `${stand}${streak(48, 196, 150, 92)}${streak(74, 206, 158, 118, 7)}${ball(174, 72, 34)}`,
	FIRST_WICKET: `${stumps(128, 208, 1.55, { fallen: true })}${ball(196, 148, 26)}`,
	FIRST_WIN: cup(128, 124, 1.7),
	FIFTY: `${bat(62, 150, 1.35, 18)}${text("50", 160, 172, 138, GOLD)}`,
	HUNDRED: `${text("100", 128, 176, 158, GOLD)}<path stroke="${CREAM}" stroke-width="9" stroke-linecap="round" d="M52 208h152"/>`,
	THREE_SIXES: `${stand}${[
		[70, 96],
		[128, 66],
		[186, 96],
	]
		.map(([x, y]) => streak(x - 34, 208, x, y, 9) + ball(x, y, 25))
		.join("")}`,
	PERFECT_TEN: `<circle cx="128" cy="128" r="84" fill="none" stroke="${CREAM}" stroke-width="12"/><circle cx="128" cy="128" r="54" fill="none" stroke="${GOLD}" stroke-width="12"/>${ball(128, 128, 32)}`,
	BIG_TOTAL: `<rect x="28" y="66" width="200" height="124" rx="6" fill="#04100a" stroke="${CREAM}" stroke-width="8"/>${text("200", 128, 166, 112, GOLD)}`,
	HAT_TRICK: `<path fill="${CREAM}" d="M62 78q66-30 132 0l-9 92H71z"/><path fill="${RED}" d="M68 142h120l-3 28H71z"/><ellipse cx="128" cy="174" rx="102" ry="22" fill="${CREAM}"/>${ball(74, 212, 17)}${ball(128, 220, 17)}${ball(182, 212, 17)}`,
	FIVE_FOR: `${text("5", 84, 184, 172, GOLD)}${stumps(182, 188, 1.25)}`,
	MAIDEN: [0, 1, 2, 3, 4, 5]
		.map(
			(k) =>
				`<circle cx="${68 + (k % 3) * 60}" cy="${98 + Math.floor(k / 3) * 62}" r="21" fill="none" stroke="${CREAM}" stroke-width="7"/><circle cx="${68 + (k % 3) * 60}" cy="${98 + Math.floor(k / 3) * 62}" r="7" fill="${GOLD}"/>`,
		)
		.join(""),
	YORKED: `${stumps(168, 196, 1.35, { fallen: true })}${streak(28, 128, 92, 186)}<path stroke="${CREAM}" stroke-width="8" stroke-linecap="round" d="M28 214h200"/>${ball(110, 190, 25)}`,
	GOOD_REVIEW: `<path fill="none" stroke="${CREAM}" stroke-width="13" stroke-linejoin="round" d="M28 128q100-104 200 0q-100 104-200 0z"/>${ball(128, 128, 38)}`,
	RUN_OUT: `${stumps(188, 196, 1.3)}${streak(30, 92, 100, 110)}${streak(30, 126, 90, 134, 8)}${ball(124, 116, 28)}<path stroke="${GOLD}" stroke-width="8" stroke-linecap="round" d="M28 214h200"/>`,
	ALL_OUT: `${text("10", 128, 204, 176, GOLD)}<g fill="${CREAM}"><rect x="40" y="34" width="62" height="17" rx="7" transform="rotate(-24 71 42)"/><rect x="154" y="34" width="62" height="17" rx="7" transform="rotate(24 185 42)"/></g>`,
	LAST_OVER: `<circle cx="128" cy="138" r="78" fill="#04100a" stroke="${CREAM}" stroke-width="12"/><rect x="112" y="28" width="32" height="24" rx="5" fill="${CREAM}"/><path fill="${GOLD}" d="M128 138V76a62 62 0 0 0-59 43z"/><circle cx="128" cy="138" r="9" fill="${RED}"/>`,
	SUPER_OVER: `<path fill="${GOLD}" d="M146 24L58 146h54l-16 88 98-128h-58z"/>`,
	FULL_T20: `${text("T20", 128, 160, 122, CREAM)}<rect x="40" y="182" width="176" height="14" fill="${GOLD}"/>`,
	FULL_ONE_DAY: `${text("50", 128, 146, 138, CREAM)}${text("OVERS", 128, 206, 60, GOLD)}`,
	HARD_WIN: `<path fill="${CREAM}" d="M128 24l88 32v66q0 78-88 112q-88-34-88-112V56z"/><path fill="#0c2a1d" d="M128 46l68 25v52q0 60-68 88q-68-28-68-88V71z"/>${cup(128, 122, 1.05)}`,
	BOTH_SIDES: `${shirt(82, 126, 1.18, BLUE, "IND").replace(/font-size="38"/, 'font-size="27"')}${shirt(176, 150, 1.18, GREEN, "PAK").replace(/font-size="38"/, 'font-size="27"')}`,
	BOTH_GROUNDS: `<path fill="${CREAM}" d="M84 52a44 44 0 0 1 44 44q0 32-44 84q-44-52-44-84a44 44 0 0 1 44-44z"/><circle cx="84" cy="96" r="18" fill="${BLUE}"/><path fill="${GOLD}" d="M176 82a44 44 0 0 1 44 44q0 32-44 84q-44-52-44-84a44 44 0 0 1 44-44z"/><circle cx="176" cy="126" r="18" fill="${GREEN}"/>`,
	WINS_10: `${cup(128, 124, 1.8)}${text("10", 128, 112, 78, "#0c2a1d")}`,
	RUNS_1000: `${text("1000", 128, 150, 112, GOLD)}${bat(128, 196, 1.05, 90)}`,
	WICKETS_50: `${text("50", 78, 176, 122, GOLD)}${stumps(196, 180, 0.95, { fallen: true })}`,
};

const font = (
	await readFile(
		new URL(
			"../../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2",
			import.meta.url,
		),
	)
).toString("base64");
const page_ = (
	id,
) => `<style>@font-face{font-family:B;font-weight:800;src:url(data:font/woff2;base64,${font})}body{margin:0}svg{display:block}text{font-family:B}</style>
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs>
<radialGradient id="ball" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#ff6a4d"/><stop offset=".55" stop-color="#c81e1e"/><stop offset="1" stop-color="#5e0710"/></radialGradient>
<linearGradient id="bg" x2="0" y2="1"><stop offset="0" stop-color="#14523a"/><stop offset="1" stop-color="#07180f"/></linearGradient></defs>
<rect width="256" height="256" fill="url(#bg)"/><path fill="#ffffff" opacity=".04" d="M0 0h64L0 64zM128 0h64L0 192v-64zM256 0v64L64 256H0zM256 128v64l-64 64h-64z"/>${ART[id]}<rect width="256" height="9" y="247" fill="${GOLD}"/></svg>`;

const source = await readFile(new URL("../../src/profile.ts", import.meta.url), "utf8");
const list = [
	...source.matchAll(
		/\{ id: "([A-Z0-9_]+)", name: "([^"]+)", text: "([^"]+)"(?:, progress: \{ stat: "(\w+)", goal: (\d+) \})? \}/g,
	),
].map(([, id, name, text, stat, goal]) => ({ id, name, text, stat: stat?.toUpperCase(), goal }));
const ids = list.map((a) => a.id);
const out = new URL("../../public/achievements/", import.meta.url).pathname;
const steam = new URL("../../desktop/steam/achievements/", import.meta.url).pathname;
await mkdir(out, { recursive: true });
await mkdir(steam, { recursive: true });
const partner = new URL("../../desktop/steam/partner/", import.meta.url).pathname;
await mkdir(partner, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
for (const id of ids) {
	if (!ART[id]) throw new Error(`No icon for ${id}`);
	await page.setContent(page_(id));
	await page.evaluate(() => document.fonts.ready);
	await writeFile(`${out}${id}.png`, await page.screenshot());
	await writeFile(`${steam}${id}_ACHIEVED.jpg`, await page.screenshot({ type: "jpeg", quality: 95 }));
	await page.addStyleTag({ content: "svg{filter:grayscale(1) brightness(.55)}" });
	await writeFile(`${steam}${id}_UNACHIEVED.jpg`, await page.screenshot({ type: "jpeg", quality: 95 }));
}
await browser.close();

const csv = (rows) => `${rows.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c}"` : c)).join(",")).join("\n")}\n`;
await writeFile(
	`${partner}achievements-definitions.csv`,
	csv([
		"api_name setid permission spoiler archived progress_stat_name progress_stat_min progress_stat_max".split(" "),
		...list.map((a) => [a.id, "0", "Client", "0", "0", a.stat ?? "", a.stat ? "0" : "", a.goal ?? ""]),
	]),
);
await writeFile(
	`${partner}achievements-localization.csv`,
	csv([
		["api_name", "field", "english"],
		...list.flatMap((a) => [
			[a.id, "name", a.name],
			[a.id, "description", a.text],
		]),
	]),
);
console.log(`${ids.length} achievements`);
