// Pack the large pictures in public/models as KTX2, which the graphics card reads without unpacking.
// BASISU=<path to basisu 2.50> node tools/textures/pack.mjs [part of a name]
//
// The WebP files and the pictures inside the GLB files stay the originals. Run this after changing one: only what has
// changed is packed again. Each is packed several ways, and the smallest that is close enough to the original is kept.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { pictures } from "./pictures.ts";

const run = promisify(execFile);
const basisu = process.env.BASISU ?? "basisu";
const LIST = "tools/textures/packed.json";
/**
 * Block size, which sets the memory on phones and Macs, and quality, which sets the download. Smallest first. Large
 * blocks smear the edges between colours, such as the trim of a shirt, and only do for data.
 */
const WAYS = {
	colour: [
		[4, 60],
		[4, 85],
		[4, 95],
	],
	data: [
		[8, 50],
		[8, 80],
		[6, 60],
		[4, 60],
		[4, 85],
		[4, 95],
	],
};
/**
 * How close to the original a picture must be:
 * - decibels over the whole picture;
 * - decibels over the worst patch of 64 by 64 pixels;
 * - how much of the fine detail may go, as a share of how much each patch of 16 by 16 pixels varies, in all but the worst
 *   twentieth of the patches with detail in them. Decibels miss this: the stitching of a shirt and the grain of the skin
 *   are faint and cover little of the picture.
 * What large blocks lose shows more, as it goes in squares.
 */
const CLOSE = { colour: [40, 28.5, 0.24], data: [38, 31, 0.24], large: [43, 31, 0.12] };
/** A patch varying less than this has no detail to lose. */
const DETAIL = 60;
const RGBA32 = 13;

const { instance } = await WebAssembly.instantiate(
	readFileSync("src/render/basis.wasm"),
	new Proxy({}, { get: () => new Proxy({}, { get: () => () => 0 }) }),
);
const basis = instance.exports;
basis._initialize();
basis.init();
function unpack(file) {
	const from = basis.malloc(file.length);
	new Uint8Array(basis.memory.buffer).set(file, from);
	if (!basis.open(from, file.length)) throw new Error("Not a KTX2 file");
	const size = basis.bytes(0, RGBA32);
	const to = basis.malloc(size);
	if (!basis.transcode(0, RGBA32, to, size)) throw new Error("Could not be unpacked");
	const out = Buffer.from(basis.memory.buffer.slice(to, to + size));
	basis.free(to);
	basis.free(from);
	return out;
}

const decibels = (sum, n) => (sum ? 10 * Math.log10((255 * 255 * n) / sum) : 99);
/** How close two pictures of four bytes a pixel are. */
function compare(a, b, width, channels) {
	const across = Math.ceil(width / 64);
	const patches = new Float64Array(across * Math.ceil(a.length / 4 / width / 64));
	let all = 0;
	for (let i = 0; i < a.length; i += 4) {
		let d = 0;
		for (let c = 0; c < channels; c++) d += (a[i + c] - b[i + c]) ** 2;
		const p = i / 4;
		patches[Math.floor(p / width / 64) * across + Math.floor((p % width) / 64)] += d;
		all += d;
	}
	return [decibels(all, (a.length / 4) * channels), decibels(Math.max(...patches), 64 * 64 * channels)];
}

/** The share of the fine detail that is gone. */
function lost(a, b, width, channels) {
	const across = width / 16;
	const patches = across * (a.length / 4 / width / 16);
	const [sum, squares, error] = [0, 0, 0].map(() => new Float64Array(patches * channels));
	for (let i = 0; i < a.length; i += 4) {
		const p = i / 4;
		const at = (Math.floor(p / width / 16) * across + Math.floor((p % width) / 16)) * channels;
		for (let c = 0; c < channels; c++) {
			sum[at + c] += a[i + c];
			squares[at + c] += a[i + c] ** 2;
			error[at + c] += (a[i + c] - b[i + c]) ** 2;
		}
	}
	const shares = [];
	for (let p = 0; p < patches; p++) {
		let varies = 0;
		let wrong = 0;
		for (let i = p * channels; i < (p + 1) * channels; i++) {
			varies += squares[i] - sum[i] ** 2 / 256;
			wrong += error[i];
		}
		if (varies / 256 / channels > DETAIL) shares.push(wrong / varies);
	}
	shares.sort((x, y) => x - y);
	return shares[Math.floor(shares.length * 0.95)] ?? 0;
}

const only = process.argv[2] ?? "";
const done = existsSync(LIST) ? JSON.parse(readFileSync(LIST, "utf8")) : {};
const all = pictures();
const wanted = new Set(all.map((p) => p.to));
for (const to of Object.keys(done))
	if (!wanted.has(to)) {
		rmSync(to, { force: true });
		delete done[to];
	}
const save = () =>
	writeFileSync(LIST, `${JSON.stringify(Object.fromEntries(Object.entries(done).sort()), null, "\t")}\n`);
const queue = all.filter((p) => p.to.includes(only));
const dir = mkdtempSync(`${tmpdir()}/eden-pack-`);

async function pack({ to, bytes, srgb }, n) {
	const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
	if (done[to]?.from === hash && existsSync(to)) return;
	const { isOpaque } = await sharp(bytes).stats();
	const original = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const png = `${dir}/${n}.png`;
	await sharp(bytes)[isOpaque ? "removeAlpha" : "ensureAlpha"]().png({ compressionLevel: 1 }).toFile(png);
	const kind = srgb ? "colour" : "data";
	let best;
	for (const [block, quality] of WAYS[kind]) {
		const out = `${dir}/${n}-${block}-${quality}.ktx2`;
		const how = [`-ldr_${block}x${block}i`, "-quality", String(quality), srgb ? "-srgb" : "-linear"];
		await run(basisu, ["-file", png, "-output_file", out, "-mipmap", "-mip_filter", "box", "-no_stats", ...how]);
		const { width } = original.info;
		const channels = isOpaque ? 3 : 4;
		const packed = unpack(readFileSync(out));
		const [mean, worst] = compare(original.data, packed, width, channels);
		const gone = lost(original.data, packed, width, channels);
		const [close, least, most] = CLOSE[block > 4 ? "large" : kind];
		const size = statSync(out).size;
		const good = mean >= close && worst >= least && gone <= most;
		// If none is good enough, the closest will have to do.
		if (!best || (good && (!best.good || size < best.size)) || (!good && !best.good && mean > best.mean))
			best = { out, good, size, mean, worst, gone, block, quality };
		if (good) break;
	}
	mkdirSync(dirname(to), { recursive: true });
	writeFileSync(`${to}.part`, readFileSync(best.out));
	renameSync(`${to}.part`, to);
	const round = (x) => Math.round(x * 10) / 10;
	done[to] = {
		from: hash,
		block: best.block,
		quality: best.quality,
		decibels: round(best.mean),
		worst: round(best.worst),
		lost: round(best.gone * 100),
	};
	save();
	console.log(
		to,
		bytes.length >> 10,
		"->",
		best.size >> 10,
		"KB",
		`${best.block}x${best.block}`,
		done[to].decibels,
		done[to].worst,
		`${done[to].lost}%`,
	);
}
// The packer uses every core itself for part of the time, so a few at once keep them busy.
let next = 0;
await Promise.all(
	Array.from({ length: 4 }, async () => {
		while (next < queue.length) {
			const n = next++;
			await pack(queue[n], n);
		}
	}),
);
save();
rmSync(dir, { recursive: true });
