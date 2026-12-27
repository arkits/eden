/** A worker that decodes a picture and hands back a smaller one. See SmallPictures in assets.ts. */
export interface Shrunk {
	picture: ImageBitmap;
	/** How many there were at full size. */
	pixels: number;
}

/** The size to keep a picture at: at most `shrink` times smaller, with at least 512 pixels left on the short side. */
export function keptSize(width: number, height: number, shrink: number): [number, number] {
	const k = Math.min(shrink, Math.max(1, Math.min(width, height) / 512));
	return [Math.round(width / k), Math.round(height / k)];
}

/** Alpha often holds a mask of its own, so the colours under it have to come through untouched. */
const PLAIN: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };

async function smaller(blob: Blob, shrink: number): Promise<Shrunk> {
	const full = await createImageBitmap(blob, PLAIN);
	const pixels = full.width * full.height;
	const [resizeWidth, resizeHeight] = keptSize(full.width, full.height, shrink);
	if (resizeWidth === full.width) return { picture: full, pixels };
	const picture = await createImageBitmap(full, { ...PLAIN, resizeWidth, resizeHeight, resizeQuality: "high" });
	full.close();
	return { picture, pixels };
}

// Tests read this file outside a worker.
if (typeof document === "undefined" && typeof self !== "undefined")
	self.onmessage = async ({ data }: MessageEvent<{ blob: Blob; shrink: number }>) => {
		try {
			const done = await smaller(data.blob, data.shrink);
			self.postMessage(done, { transfer: [done.picture] });
		} catch (e) {
			self.postMessage({ error: String(e) });
		}
	};
