/**
 * A recorded ball is some 12 MB of poses, too much to keep one for every ball of a match. Packed, it is about a thirtieth
 * of that. Most things in it move smoothly or not at all, so each number keeps only the frames where it leaves the
 * straight line between its neighbours, as far as `slack` lets it stray. This file is also the worker that does it.
 */

/** Longest straight line, in frames. */
const LONGEST = 255;
const HEAD = 3;

/** Every number ends up within its `slack` of where it was. */
export function pack(frames: readonly Float32Array[], slack: Float32Array): Uint8Array<ArrayBuffer> {
	const n = frames.length;
	const width = slack.length;
	const gaps = new Bytes(n * 128);
	// Each value as the change since the last, split so that the bytes that hardly vary lie together.
	const [low, mid, high] = [new Bytes(n * 128), new Bytes(n * 128), new Bytes(n * 128)];
	const track = new Float64Array(n);
	for (let c = 0; c < width; c++) {
		for (let t = 0; t < n; t++) track[t] = (frames[t] as Float32Array)[c] as number;
		// Rounding a value may move it by half a step, which leaves this much for the lines between.
		const step = ((slack[c] as number) * 2) / 3;
		let last = 0;
		const put = (gap: number, v: number) => {
			const to = Math.round(v / step) || 0;
			const d = to - last;
			last = to;
			const z = d < 0 ? -2 * d - 1 : 2 * d;
			gaps.push(gap);
			low.push(z & 255);
			mid.push((z >> 8) & 255);
			high.push((z >> 16) & 255);
		};
		put(0, track[0] as number);
		for (let at = 0; at < n - 1; ) {
			const from = last * step;
			let to = at + 1;
			// The slopes that pass near enough to every frame so far.
			let [least, most] = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
			for (let t = at + 1; t < n && t - at <= LONGEST; t++) {
				const rise = (track[t] as number) - from;
				const slope = rise / (t - at);
				if (slope >= least && slope <= most) to = t;
				least = Math.max(least, (rise - step) / (t - at));
				most = Math.min(most, (rise + step) / (t - at));
				if (least > most) break;
			}
			put(to - at, track[to] as number);
			at = to;
		}
	}
	const head = new Uint8Array(Uint32Array.of(n, width, gaps.length).buffer);
	const parts = [head, new Uint8Array(slack.slice().buffer), gaps.view, low.view, mid.view, high.view];
	const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

export function unpack(file: Uint8Array): Float32Array<ArrayBuffer>[] {
	const words = file.slice(0, HEAD * 4).buffer;
	const [n = 0, width = 0, count = 0] = new Uint32Array(words);
	let at = HEAD * 4;
	const take = (length: number) => {
		at += length;
		return file.subarray(at - length, at);
	};
	const slack = new Float32Array(take(width * 4).slice().buffer);
	const [gaps, low, mid, high] = [take(count), take(count), take(count), take(count)];
	if (high.length < count) throw new Error("Recording cut short");
	const frames = Array.from({ length: n }, () => new Float32Array(width));
	let k = 0;
	for (let c = 0; c < width; c++) {
		const step = ((slack[c] as number) * 2) / 3;
		let last = 0;
		let from = 0;
		for (let t = 0; t < n; ) {
			const z = (low[k] as number) | ((mid[k] as number) << 8) | ((high[k] as number) << 16);
			const gap = gaps[k++] as number;
			last += z & 1 ? -(z + 1) / 2 : z / 2;
			const to = last * step;
			if (!gap) (frames[0] as Float32Array)[c] = to;
			for (let i = 1; i <= gap; i++) (frames[t - 1 + i] as Float32Array)[c] = from + ((to - from) * i) / gap;
			from = to;
			t += gap || 1;
		}
	}
	return frames;
}

/** Bytes one after another, with room for more. */
class Bytes {
	length = 0;
	private data: Uint8Array;
	constructor(room: number) {
		this.data = new Uint8Array(room);
	}
	push(b: number) {
		if (this.length === this.data.length) {
			const more = new Uint8Array(this.length * 2 + 64);
			more.set(this.data);
			this.data = more;
		}
		this.data[this.length++] = b;
	}
	get view() {
		return this.data.subarray(0, this.length);
	}
}

/** A packed recording. The browser can move a Blob to disk, which it cannot do with an array. */
export interface Packed {
	blob: Blob;
	/** Older browsers have nothing to squeeze it with. */
	squeezed: boolean;
}
const KIND = "deflate-raw";

export async function store(frames: readonly Float32Array[], slack: Float32Array): Promise<Packed> {
	const blob = new Blob([pack(frames, slack)]);
	if (typeof CompressionStream === "undefined") return { blob, squeezed: false };
	const small = await new Response(blob.stream().pipeThrough(new CompressionStream(KIND))).blob();
	return { blob: small, squeezed: true };
}
export async function fetchBack({ blob, squeezed }: Packed): Promise<Float32Array<ArrayBuffer>[]> {
	const stream = squeezed ? blob.stream().pipeThrough(new DecompressionStream(KIND)) : blob.stream();
	return unpack(new Uint8Array(await new Response(stream).arrayBuffer()));
}

export type Order = { id: number } & ({ frames: Float32Array[]; slack: Float32Array } | { packed: Packed });
export type Done = { id: number } & ({ packed: Packed } | { frames: Float32Array[] } | { error: string });

// Tests, and browsers where a worker cannot start, use this file outside one.
if (typeof document === "undefined" && typeof self !== "undefined" && typeof self.postMessage === "function")
	self.onmessage = async ({ data }: MessageEvent<Order>) => {
		const { id } = data;
		const answer = (done: Done, transfer: Transferable[] = []) => self.postMessage(done, { transfer });
		try {
			if ("packed" in data) {
				const frames = await fetchBack(data.packed);
				answer(
					{ id, frames },
					frames.map((f) => f.buffer),
				);
			} else answer({ id, packed: await store(data.frames, data.slack) });
		} catch (e) {
			answer({ id, error: String(e) });
		}
	};
