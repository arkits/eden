// Draws every app icon from assets/icon.svg: build/icon.{png,ico,icns}, the two Steamworks icons, and the ones for
// installing the web version in public/icons.
// node scripts/icons.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("playwright");
const svg = readFileSync(`${root}assets/icon.svg`, "utf8");
const square = svg.replace('rx="14"', 'rx="0"');
mkdirSync(`${root}desktop/build`, { recursive: true });
mkdirSync(`${root}desktop/steam/store`, { recursive: true });

const browser = await chromium.launch();
const draw = async (size, { art = svg, inset = 0, type = "png" } = {}) => {
	const page = await browser.newPage({ viewport: { width: size, height: size } });
	const pad = Math.round(size * inset);
	await page.setContent(
		`<style>*{margin:0}body{padding:${pad}px;background:transparent}svg{display:block;width:${size - pad * 2}px;height:${size - pad * 2}px}</style>${art}`,
	);
	const shot = await page.screenshot(type === "png" ? { omitBackground: true } : { type, quality: 96 });
	await page.close();
	return shot;
};

/** An .ico holding PNG images. */
async function ico(sizes) {
	const images = await Promise.all(sizes.map((s) => draw(s)));
	const head = Buffer.alloc(6 + 16 * sizes.length);
	head.writeUInt16LE(1, 2);
	head.writeUInt16LE(sizes.length, 4);
	let at = head.length;
	images.forEach((img, i) => {
		const o = 6 + i * 16;
		head.writeUInt8(sizes[i] % 256, o);
		head.writeUInt8(sizes[i] % 256, o + 1);
		head.writeUInt16LE(1, o + 4);
		head.writeUInt16LE(32, o + 6);
		head.writeUInt32LE(img.length, o + 8);
		head.writeUInt32LE(at, o + 12);
		at += img.length;
	});
	return Buffer.concat([head, ...images]);
}
/** An .icns holding PNG images. macOS icons leave a margin around the tile. */
async function icns() {
	const kinds = { ic07: 128, ic08: 256, ic09: 512, ic10: 1024, ic11: 32, ic12: 64, ic13: 256, ic14: 512 };
	const parts = [];
	for (const [kind, size] of Object.entries(kinds)) {
		const img = await draw(size, { inset: 0.098 });
		const h = Buffer.alloc(8);
		h.write(kind, 0, "ascii");
		h.writeUInt32BE(img.length + 8, 4);
		parts.push(h, img);
	}
	const body = Buffer.concat(parts);
	const h = Buffer.alloc(8);
	h.write("icns", 0, "ascii");
	h.writeUInt32BE(body.length + 8, 4);
	return Buffer.concat([h, body]);
}

const out = (path, data) => writeFileSync(`${root}desktop/${path}`, data);
out("build/icon.png", await draw(512));
out("build/icon.ico", await ico([16, 24, 32, 48, 64, 128, 256]));
out("build/icon.icns", await icns());
out("steam/store/community_icon.jpg", await draw(184, { art: square, type: "jpeg" }));
out("steam/store/shortcut_icon.ico", await ico([16, 32, 48, 64, 256]));
out("steam/store/shortcut_icon.png", await draw(256));
// Phones cut these two to their own shape, so they fill the square.
out("../public/icons/apple.png", await draw(180, { art: square }));
out("../public/icons/maskable.png", await draw(512, { art: square }));
out("../public/icons/192.png", await draw(192));
out("../public/icons/512.png", await draw(512));
await browser.close();
console.log("Icons written");
