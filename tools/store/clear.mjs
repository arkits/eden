import { writeFileSync } from "node:fs";

/**
 * Save a picture of lines on black as WebP, with the black made see-through so that it can lie over a photograph. The
 * browser keeps every step of that exactly, so make the files smaller before they go in public/menu/lines:
 * magick in.webp -quality 70 -define webp:alpha-quality=60 -define webp:method=6 out.webp
 */
export async function saveClear(page, png, path) {
	const webp = await page.evaluate(
		async (src) => {
			const image = new Image();
			image.src = src;
			await image.decode();
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const c = canvas.getContext("2d");
			c.drawImage(image, 0, 0);
			const all = c.getImageData(0, 0, canvas.width, canvas.height);
			const d = all.data;
			for (let i = 0; i < d.length; i += 4) {
				const most = Math.max(d[i], d[i + 1], d[i + 2]);
				const solid = Math.max(0, (most - 6) / 249);
				// What is left out takes the colour of the lines, so that it doesn't darken their edges.
				for (let k = 0; k < 3; k++) d[i + k] = solid ? (d[i + k] / most) * 255 : [80, 200, 150][k];
				d[i + 3] = solid * 255;
			}
			c.putImageData(all, 0, 0);
			return canvas.toDataURL("image/webp", 0.7);
		},
		`data:image/png;base64,${png.toString("base64")}`,
	);
	writeFileSync(path, Buffer.from(webp.split(",")[1], "base64"));
}
