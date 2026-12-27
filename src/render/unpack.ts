/** A worker that turns a KTX2 picture into blocks this graphics card reads. See PackedPictures in packed.ts. */
export interface Order {
	id: number;
	file: ArrayBuffer;
	/** How many times smaller to make a large picture each way. */
	shrink: number;
	formats: Formats;
}
/** For each size of block a file can hold, what to turn it into: a number basis.wasm knows. */
export type Formats = Record<4 | 6 | 8, number>;
export interface Level {
	data: Uint8Array<ArrayBuffer>;
	width: number;
	height: number;
}
export interface Unpacked {
	id: number;
	block: 4 | 6 | 8;
	levels: Level[];
}

/** What tools/textures/transcoder.cpp exports. */
interface Basis {
	memory: WebAssembly.Memory;
	_initialize(): void;
	init(): void;
	malloc(size: number): number;
	free(at: number): void;
	open(file: number, size: number): number;
	width(): number;
	height(): number;
	block(): number;
	levels(): number;
	bytes(level: number, format: number): number;
	transcode(level: number, format: number, to: number, size: number): number;
}

/** How many of the largest levels to leave out. Like `keptSize`, it keeps at least 512 pixels on the short side. */
export function leftOut(width: number, height: number, shrink: number): number {
	return Math.floor(Math.log2(Math.min(shrink, Math.max(1, Math.min(width, height) / 512))));
}

function unpack(basis: Basis, { id, file, shrink, formats }: Order): Unpacked {
	const from = basis.malloc(file.byteLength);
	new Uint8Array(basis.memory.buffer).set(new Uint8Array(file), from);
	try {
		if (!basis.open(from, file.byteLength)) throw new Error("Not a picture this can read");
		const [width, height, block] = [basis.width(), basis.height(), basis.block() as Unpacked["block"]];
		const levels: Level[] = [];
		for (let i = leftOut(width, height, shrink); i < basis.levels(); i++) {
			const size = basis.bytes(i, formats[block]);
			const to = basis.malloc(size);
			const ok = basis.transcode(i, formats[block], to, size);
			// Getting room may have moved the memory, so look it up again.
			const data = new Uint8Array(size);
			if (ok) data.set(new Uint8Array(basis.memory.buffer, to, size));
			basis.free(to);
			if (!ok) throw new Error(`Level ${i} could not be read`);
			levels.push({ data, width: Math.max(1, width >> i), height: Math.max(1, height >> i) });
		}
		return { id, block, levels };
	} finally {
		basis.free(from);
	}
}

// Tests read this file outside a worker.
if (typeof document === "undefined" && typeof self !== "undefined") {
	let basis: Promise<Basis> | undefined;
	const load = async (module: WebAssembly.Module) => {
		// It only asks for a console and to be told when its memory grows.
		const none = new Proxy({}, { get: () => () => 0 });
		const { exports } = await WebAssembly.instantiate(module, { env: none, wasi_snapshot_preview1: none });
		const b = exports as unknown as Basis;
		b._initialize();
		b.init();
		return b;
	};
	self.onmessage = async ({ data }: MessageEvent<WebAssembly.Module | Order>) => {
		if (data instanceof WebAssembly.Module) {
			basis = load(data);
			// Whoever asks for a picture hears about it.
			basis.catch(() => {});
			return;
		}
		try {
			const done = unpack(await (basis as Promise<Basis>), data);
			self.postMessage(done, { transfer: done.levels.map((l) => l.data.buffer) });
		} catch (e) {
			self.postMessage({ id: data.id, error: String(e) });
		}
	};
}
