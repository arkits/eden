// Lays out every Steam store and library image from the stills. Sizes are the ones Valve asks for.
// node tools/store/capsules.mjs <stills dir>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const dir = process.argv[2];
const out = new URL("../../desktop/steam/store/", import.meta.url).pathname;
await mkdir(out, { recursive: true });
const font = (w) =>
	readFile(
		new URL(
			`../../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-${w}-normal.woff2`,
			import.meta.url,
		),
		"base64",
	);
const [f800, f700] = await Promise.all([font(800), font(700)]);
const art = {};
for (const n of ["key", "hero", "tall", "square", "ground"])
	art[n] = `data:image/png;base64,${await readFile(`${dir}/${n}.png`, "base64")}`;

/** The title, at a size given by the height of the capital E. */
const logo = (px, style = "", row = false) =>
	`<div class="logo${row ? " row" : ""}" style="font-size:${px}px;${style}">Eden<small>T20 Cricket</small></div>`;
const shade = (css) => `<i style="background:${css}"></i>`;
const pic = (n, pos = "50% 50%", scale = 1) =>
	`<b style="background-image:url(${art[n]});background-position:${pos};transform:scale(${scale});transform-origin:${pos}"></b>`;
const LEFT = shade("linear-gradient(90deg,#04100bf2 0,#04100bcc 32%,#04100b33 58%,transparent 72%)");
const FOOT = shade("linear-gradient(0deg,#04100bfa 0,#04100be0 22%,#04100b55 42%,transparent 56%)");

const IMAGES = {
	header_capsule: [920, 430, pic("key", "60% 46%", 1.12) + LEFT + logo(232, "left:46px;top:84px")],
	small_capsule: [462, 174, pic("key", "80% 40%", 1.25) + LEFT + logo(118, "left:20px;top:26px")],
	main_capsule: [1232, 706, pic("key") + LEFT + logo(330, "left:70px;top:170px")],
	vertical_capsule: [
		748,
		896,
		pic("square", "50% 30%", 1.04) + FOOT + logo(250, "left:0;right:0;bottom:44px;text-align:center"),
	],
	page_background: [
		1438,
		810,
		pic("ground") + shade("#04100bb8") + shade("radial-gradient(circle at 50% 30%,transparent,#04100b 85%)"),
	],
	library_capsule: [
		600,
		900,
		pic("tall", "50% 0", 1.08) + FOOT + logo(224, "left:0;right:0;bottom:50px;text-align:center"),
	],
	library_header: [920, 430, pic("key", "60% 46%", 1.12) + LEFT + logo(232, "left:46px;top:84px")],
	library_hero: [3840, 1240, pic("hero")],
	library_logo: [1280, 720, logo(540, "left:0;right:0;top:64px;text-align:center"), true],
	trailer_poster: [1920, 1080, pic("key") + LEFT + logo(500, "left:110px;top:270px")],
};
const browser = await chromium.launch();
for (const [name, [w, h, body, clear]] of Object.entries(IMAGES)) {
	const page = await browser.newPage({ viewport: { width: w, height: h } });
	await page.setContent(`<style>
@font-face{font-family:B;font-weight:800;src:url(data:font/woff2;base64,${f800})}
@font-face{font-family:B;font-weight:700;src:url(data:font/woff2;base64,${f700})}
*{margin:0;box-sizing:border-box}body{width:${w}px;height:${h}px;overflow:hidden;position:relative;background:${clear ? "transparent" : "#07130d"}}
b,i{position:absolute;inset:0;background-size:cover}
b{filter:contrast(1.1) saturate(1.12) brightness(1.04)}
.logo{position:absolute;font:800 1em/.76 B;letter-spacing:-.02em;color:#fdf6e6;text-shadow:0 .02em .09em #0009}
.logo small{display:block;font:700 .238em/1 B;letter-spacing:.005em;color:#ffb52e;margin-top:.42em;margin-left:.13em}
.logo[style*=center] small{margin-left:0}
</style>${body}`);
	await page.evaluate(() => document.fonts.ready);
	await page.waitForTimeout(150);
	const png = clear;
	await writeFile(
		`${out}${name}.${png ? "png" : "jpg"}`,
		await page.screenshot(png ? { omitBackground: true } : { type: "jpeg", quality: 93 }),
	);
	await page.close();
}
await browser.close();
console.log(`${Object.keys(IMAGES).length} images in desktop/steam/store`);
