// Put some clips into a packed anims.glb and leave the rest exactly as they are. Reading the file and packing it again
// moves every rotation by a rounding step, because the meshopt filters lose a little each time. This works on the
// filtered bytes instead, which the rest of the compression keeps.
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;

const EXT = "EXT_meshopt_compression";
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const padded = (bytes, fill) => Buffer.concat([bytes, Buffer.alloc(-bytes.byteLength & 3, fill)]);

/** The document and its views, with the filters still on. */
function open(glb) {
	const length = glb.readUInt32LE(12);
	const json = JSON.parse(glb.subarray(20, 20 + length));
	const bin = glb.subarray(28 + length);
	const views = json.bufferViews.map(({ extensions }) => {
		const { byteOffset = 0, byteLength, byteStride, count, mode, filter } = extensions[EXT];
		const bytes = new Uint8Array(count * byteStride);
		MeshoptDecoder.decodeGltfBuffer(bytes, count, byteStride, bin.subarray(byteOffset, byteOffset + byteLength), mode);
		return { kind: `${filter} ${byteStride}`, mode, filter, byteStride, bytes };
	});
	return { json, views };
}

/** `glb` with the clips named in `names` taken from `other`. Both are packed by install.mjs. */
export function splice(glb, other, names) {
	const [base, more] = [open(glb), open(other)];
	const wanted = new Map(more.json.animations.filter((a) => names.has(a.name)).map((a) => [a.name, a]));
	const parts = new Map(base.views.map((v) => [v.kind, { ...v, chunks: [], size: 0 }]));
	const accessors = [];
	const taker = ({ json, views }) => {
		const seen = new Map();
		return (index) => {
			if (seen.has(index)) return seen.get(index);
			const accessor = json.accessors[index];
			const view = views[accessor.bufferView];
			const part = parts.get(view.kind);
			const start = accessor.byteOffset ?? 0;
			part.chunks.push(view.bytes.subarray(start, start + accessor.count * view.byteStride));
			accessors.push({ ...accessor, bufferView: [...parts.keys()].indexOf(view.kind), byteOffset: part.size });
			part.size += accessor.count * view.byteStride;
			seen.set(index, accessors.length - 1);
			return accessors.length - 1;
		};
	};
	const copy = (animation, take) => ({
		...animation,
		samplers: animation.samplers.map((s) => ({ ...s, input: take(s.input), output: take(s.output) })),
	});
	const [old, fresh] = [taker(base), taker(more)];
	const animations = base.json.animations.map((a) => {
		const next = wanted.get(a.name);
		wanted.delete(a.name);
		return next ? copy(next, fresh) : copy(a, old);
	});
	animations.push(...[...wanted.values()].map((a) => copy(a, fresh)));

	const chunks = [];
	const total = { packed: 0, plain: 0 };
	const bufferViews = [...parts.values()].map(({ mode, filter, byteStride, chunks: bytes, size }) => {
		const count = size / byteStride;
		const packed = MeshoptEncoder.encodeGltfBuffer(Buffer.concat(bytes), count, byteStride, mode);
		const at = { ...total };
		chunks.push(padded(packed, 0));
		total.packed += chunks.at(-1).byteLength;
		total.plain += size;
		return {
			buffer: 1,
			byteOffset: at.plain,
			byteLength: size,
			extensions: {
				[EXT]: { buffer: 0, byteOffset: at.packed, byteLength: packed.byteLength, mode, filter, byteStride, count },
			},
		};
	});
	const buffers = [
		{ byteLength: total.packed },
		{ byteLength: total.plain, extensions: { [EXT]: { fallback: true } } },
	];
	const json = padded(Buffer.from(JSON.stringify({ ...base.json, accessors, bufferViews, buffers, animations })), 0x20);
	const chunk = (type, bytes) => {
		const head = Buffer.alloc(8);
		head.writeUInt32LE(bytes.byteLength, 0);
		head.writeUInt32LE(type, 4);
		return [head, bytes];
	};
	const body = Buffer.concat([...chunk(JSON_CHUNK, json), ...chunk(BIN_CHUNK, Buffer.concat(chunks))]);
	const head = Buffer.from(glb.subarray(0, 12));
	head.writeUInt32LE(12 + body.byteLength, 8);
	return Buffer.concat([head, body]);
}
