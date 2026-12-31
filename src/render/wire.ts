import * as THREE from "three";
import { CIRCLE_R, CREASE_Z, STUMPS_HALF_WIDTH, STUMPS_HEIGHT, STUMPS_Z } from "../sim/ballistics.ts";
import { PITCH_L, PITCH_W } from "./textures.ts";

/** Faces that meet at less than this are one surface, and get no line between them. */
const BEND = Math.cos((24 * Math.PI) / 180);
/** Far too many, far too small, or not solid. They would only be noise as lines. */
const SKIP = /Seats|SidelinePeople|Leaves|Glass|Net|Litter|Glow|Beam/i;

/** How solid the lines are. Branches without their leaves are a tangle, so those are fainter. */
const STRENGTH = 0.36;
const BRANCHES = 0.13;

/** How many corners or faces to look at before letting the next frame have its turn, if it is time. */
const BITE = 1500;
/** Time to spend on it in each frame, in milliseconds. */
const SPELL = 5;

/** The edges of a shape, without the lines that only split flat faces into triangles. Pairs of points. */
function* edges(g: THREE.BufferGeometry): Generator<void, number[]> {
	const p = g.attributes.position as THREE.BufferAttribute;
	g.computeBoundingBox();
	const { min, max } = g.boundingBox as THREE.Box3;
	const fine = Math.max(1e-9, Math.max(max.x - min.x, max.y - min.y, max.z - min.z) / 180_000);
	// Corners in the same place are one corner, whatever their normals and colours.
	const same = new Map<number, number>();
	const one = new Uint32Array(p.count);
	const at: number[] = [];
	for (let i = 0; i < p.count; i++) {
		if (i % BITE === 0) yield;
		const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
		const key =
			(Math.round((x - min.x) / fine) * 200_000 + Math.round((y - min.y) / fine)) * 200_000 +
			Math.round((z - min.z) / fine);
		let k = same.get(key);
		if (k === undefined) {
			k = at.length / 3;
			same.set(key, k);
			at.push(x, y, z);
		}
		one[i] = k;
	}
	const n = at.length / 3;
	const faces: number[] = [];
	const open = new Map<number, number>();
	const out: number[] = [];
	const [a, b, c, u, v] = Array.from({ length: 5 }, () => new THREE.Vector3()) as [
		THREE.Vector3,
		THREE.Vector3,
		THREE.Vector3,
		THREE.Vector3,
		THREE.Vector3,
	];
	const line = (i: number, j: number) => out.push(...at.slice(i * 3, i * 3 + 3), ...at.slice(j * 3, j * 3 + 3));
	const { index } = g;
	const count = index ? index.count : p.count;
	for (let f = 0; f + 2 < count; f += 3) {
		if (f % (BITE * 3) === 0) yield;
		const t = [0, 1, 2].map((k) => one[index ? index.getX(f + k) : f + k] as number) as [number, number, number];
		if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) continue;
		a.fromArray(at, t[0] * 3);
		b.fromArray(at, t[1] * 3);
		c.fromArray(at, t[2] * 3);
		u.subVectors(b, a).cross(v.subVectors(c, a)).normalize();
		const face = faces.length;
		faces.push(u.x, u.y, u.z);
		for (let k = 0; k < 3; k++) {
			const [i, j] = [t[k] as number, t[(k + 1) % 3] as number];
			const key = i < j ? i * n + j : j * n + i;
			const other = open.get(key);
			if (other === undefined) open.set(key, face);
			else if (other >= 0) {
				open.set(key, -1);
				const dot =
					(faces[other] as number) * u.x + (faces[other + 1] as number) * u.y + (faces[other + 2] as number) * u.z;
				if (Math.abs(dot) < BEND) line(i, j);
			}
		}
	}
	for (const [key, face] of open) if (face >= 0) line(Math.floor(key / n), key % n);
	return out;
}

const SHARED = /* glsl */ `
	uniform float uPulse;
	// A ring of light that goes out from the pitch now and then.
	float ring(vec2 xz) {
		float off = (length(xz) - uPulse) / 9.0;
		return exp(-off * off) * (1.0 - smoothstep(50.0, 150.0, uPulse));
	}`;

const LINE_VERTEX = /* glsl */ `
	attribute float along;
	uniform float uTall;
	varying float vShow;
	varying vec3 vAt;
	void main() {
		vec4 w = modelMatrix * vec4(position, 1.0);
		vAt = w.xyz;
		gl_Position = projectionMatrix * viewMatrix * w;
		float away = distance(w.xyz, cameraPosition);
		// Lines only a few pixels long run together into a blur, so leave those out.
		float pixels = along * projectionMatrix[1][1] * uTall * 0.5 / away;
		vShow = smoothstep(3.0, 16.0, pixels) * mix(1.0, 0.35, smoothstep(40.0, 420.0, away));
	}`;
const LINE_FRAGMENT = /* glsl */ `
	uniform vec3 uColour;
	uniform float uStrength, uDrawn;
	varying float vShow;
	varying vec3 vAt;
	${SHARED}
	void main() {
		float r = ring(vAt.xz);
		gl_FragColor = vec4(mix(uColour, vec3(1.0, 0.706, 0.18), r * 0.25), vShow * uStrength * uDrawn * (1.0 + r * 0.35));
	}`;

const FLOOR_VERTEX = /* glsl */ `
	varying vec3 vAt;
	void main() {
		vec4 w = modelMatrix * vec4(position, 1.0);
		vAt = w.xyz;
		gl_Position = projectionMatrix * viewMatrix * w;
	}`;
/** Level ground has no edges of its own, so it gets a grid, and the pitch and its lines are drawn in. */
const FLOOR_FRAGMENT = /* glsl */ `
	uniform vec3 uColour, uInk;
	uniform float uStrength, uCircle;
	varying vec3 vAt;
	const vec3 CHALK = vec3(1.0, 0.97, 0.88), GOLD = vec3(1.0, 0.74, 0.27);
	${SHARED}
	float grid(vec2 p, float size) {
		vec2 q = p / size, w = max(fwidth(q), 1e-5);
		vec2 d = abs(fract(q - 0.5) - 0.5) / w;
		vec2 l = (1.0 - clamp(d - 0.1, 0.0, 1.0)) * (1.0 - smoothstep(0.12, 0.4, w));
		return max(l.x, l.y);
	}
	// One pixel wide, however far away it is.
	float line(float off, float px) { return 1.0 - clamp(abs(off) / px - 0.35, 0.0, 1.0); }
	void main() {
		float away = distance(vAt, cameraPosition);
		vec2 at = abs(vAt.xz), px = max(fwidth(vAt.xz), 1e-4);
		float g = max(grid(vAt.xz, 5.0) * 0.55, grid(vAt.xz, 20.0));
		float r = ring(vAt.xz);
		g *= mix(1.0, 0.3, smoothstep(30.0, 260.0, away)) * uStrength * (1.0 + r * 0.5);
		gl_FragColor = vec4(mix(uInk, mix(uColour, vec3(1.0, 0.706, 0.18), r * 0.25), clamp(g, 0.0, 1.0)), 1.0);

		// The strip, in the colour of the players, without the grid.
		vec2 half_ = vec2(${(PITCH_W / 2).toFixed(3)}, ${(PITCH_L / 2).toFixed(3)});
		vec2 in_ = clamp((half_ - at) / px + 0.5, 0.0, 1.0);
		vec3 c = mix(gl_FragColor.rgb, mix(uInk, GOLD, mix(0.16, 0.42, smoothstep(8.0, 45.0, away))), in_.x * in_.y);
		float edge = max(line(at.x - half_.x, px.x) * in_.y, line(at.y - half_.y, px.y) * in_.x);
		c = mix(c, GOLD, edge);
		// Popping, bowling and return creases.
		float marks = line(at.y - ${CREASE_Z.toFixed(3)}, px.y) * step(at.x, 1.83);
		marks = max(marks, line(at.y - ${STUMPS_Z.toFixed(3)}, px.y) * step(at.x, 1.32));
		marks = max(marks, line(at.x - 1.32, px.x) * step(${CREASE_Z.toFixed(3)}, at.y) * step(at.y, 11.2));
		c = mix(c, CHALK, marks * 0.9);
		// The fielding circle: half a circle round each set of stumps, joined up.
		float round_ = length(vec2(at.x, max(0.0, at.y - ${STUMPS_Z.toFixed(3)}))) - ${CIRCLE_R.toFixed(2)};
		c = mix(c, uColour, line(round_, max(fwidth(round_), 1e-4)) * uCircle * 0.55);
		gl_FragColor.rgb = c;
	}`;

/** The ground as a drawing: the edges of everything in it, with whatever is behind something else hidden. */
export class Wire {
	private readonly scene = new THREE.Scene();
	private readonly target = new THREE.WebGLRenderTarget(1, 1, { samples: 4 });
	private readonly given = {
		uPulse: { value: -99 },
		uTall: { value: 1 },
		uInk: { value: new THREE.Vector3(0.0273, 0.0745, 0.051) },
		uColour: { value: new THREE.Vector3(0.2, 0.66, 0.47) },
	};
	private readonly solid = new THREE.MeshBasicMaterial({
		colorWrite: false,
		side: THREE.DoubleSide,
		polygonOffset: true,
		polygonOffsetFactor: 1,
		polygonOffsetUnits: 1,
	});
	private readonly floor = new THREE.ShaderMaterial({
		name: "Wire floor",
		uniforms: { ...this.given, uStrength: { value: 0.24 }, uCircle: { value: 1 } },
		vertexShader: FLOOR_VERTEX,
		fragmentShader: FLOOR_FRAGMENT,
		side: THREE.DoubleSide,
		polygonOffset: true,
		polygonOffsetFactor: 1,
		polygonOffsetUnits: 1,
	});
	private readonly pen = new THREE.ShaderMaterial({
		name: "Wire line",
		uniforms: { ...this.given, uStrength: { value: STRENGTH }, uDrawn: { value: 0 } },
		vertexShader: LINE_VERTEX,
		fragmentShader: LINE_FRAGMENT,
		transparent: true,
		depthWrite: false,
	});
	private readonly body = new THREE.MeshBasicMaterial({
		color: new THREE.Color().setRGB(0.75, 0.55, 0.2, THREE.LinearSRGBColorSpace),
		wireframe: true,
		transparent: true,
		opacity: 0.2,
	});
	private readonly chalk = new THREE.LineBasicMaterial({ color: 0xfff3d6, transparent: true, opacity: 0.8 });
	private readonly copies: { from: THREE.Mesh; to: THREE.Object3D[] }[] = [];
	private readonly people = new Map<THREE.SkinnedMesh, THREE.SkinnedMesh>();
	private readonly quad = new THREE.Mesh(
		new THREE.BufferGeometry().setAttribute(
			"position",
			new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
		),
		new THREE.ShaderMaterial({
			name: "Wire copy",
			depthTest: false,
			depthWrite: false,
			uniforms: { t: { value: this.target.texture } },
			vertexShader: "void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }",
			fragmentShader:
				"uniform sampler2D t; void main() { gl_FragColor = vec4(texelFetch(t, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }",
		}),
	);
	private time = 0;
	waves = true;
	/** Shapes whose edges are still to be found. */
	private readonly todo: (() => Generator<void, void>)[] = [];
	private work?: Generator<void, void>;
	/** What is still fading in. */
	private readonly drawing = new Set<THREE.ShaderMaterial>();

	private readonly from: THREE.Scene;

	/** `circle` is whether the ground has a fielding circle. */
	constructor(from: THREE.Scene, still: THREE.Object3D[], circle: boolean) {
		this.from = from;
		this.scene.background = null;
		this.scene.matrixWorldAutoUpdate = false;
		this.quad.frustumCulled = false;
		from.updateMatrixWorld();
		for (const g of still) g.traverse((o) => o instanceof THREE.Mesh && this.add(o));
		(this.floor.uniforms.uCircle as THREE.IUniform).value = circle ? 1 : 0;
		this.stumps();
	}

	private add(o: THREE.Mesh) {
		const m = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.Material;
		const name = `${m.name} ${o.name}`;
		if (o instanceof THREE.SkinnedMesh || !o.visible || !(o.geometry as THREE.BufferGeometry).attributes.position)
			return;
		if (m instanceof THREE.ShaderMaterial && m.name !== "Skyline") return;
		if ((o.geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) return;
		const g = o.geometry as THREE.BufferGeometry;
		// The cut strip lies on the grass, and is drawn as part of it.
		if (!m.depthWrite || (m.transparent && m.polygonOffset)) return;
		const size = new THREE.Vector3();
		g.computeBoundingBox();
		g.boundingBox?.getSize(size).multiply(new THREE.Vector3().setFromMatrixScale(o.matrixWorld));
		const level = !(o instanceof THREE.InstancedMesh) && size.y < 0.6 && Math.min(size.x, size.z) > 30;
		const to: THREE.Object3D[] = [];
		if (o instanceof THREE.InstancedMesh) {
			if (SKIP.test(name)) return;
			const solid = new THREE.InstancedMesh(g, this.solid, o.count);
			solid.instanceMatrix = o.instanceMatrix;
			to.push(solid);
		} else to.push(new THREE.Mesh(g, level ? this.floor : this.solid));
		for (const x of to) this.place(x, 0);
		this.copies.push({ from: o, to });
		if (!SKIP.test(name) && !level) this.todo.push(() => this.trace(o, to));
	}

	private stumps() {
		const at: number[] = [];
		for (const z of [-STUMPS_Z, STUMPS_Z]) {
			const [w, y] = [STUMPS_HALF_WIDTH, STUMPS_HEIGHT];
			for (const x of [-w, 0, w]) at.push(x, 0, z, x, y, z);
			at.push(-w, y, z, w, y, z);
		}
		const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
		this.place(new THREE.LineSegments(g, this.chalk), 2);
	}

	private place(x: THREE.Object3D, order: number) {
		x.matrixAutoUpdate = false;
		x.frustumCulled = false;
		x.renderOrder = order;
		this.scene.add(x);
	}

	/** Find the edges of one shape and put them in, to fade in from there. */
	private *trace(o: THREE.Mesh, to: THREE.Object3D[]): Generator<void, void> {
		let e = yield* edges(o.geometry);
		if (o instanceof THREE.InstancedMesh) {
			const all: number[] = [];
			const [k, v] = [new THREE.Matrix4(), new THREE.Vector3()];
			for (let i = 0; i < o.count; i++) {
				if (i % 20 === 0) yield;
				o.getMatrixAt(i, k);
				for (let j = 0; j < e.length; j += 3) all.push(...v.fromArray(e, j).applyMatrix4(k).toArray());
			}
			e = all;
		}
		const lines = new THREE.BufferGeometry();
		lines.setAttribute("position", new THREE.Float32BufferAttribute(e, 3));
		const along = new Float32Array(e.length / 3);
		// Most shapes are kept in small whole numbers, and only their place in the world makes them full size.
		const [sx, sy, sz] = new THREE.Vector3().setFromMatrixScale(o.matrixWorld).toArray();
		for (let i = 0; i < e.length; i += 6)
			along[i / 3] = along[i / 3 + 1] = Math.hypot(
				((e[i] as number) - (e[i + 3] as number)) * sx,
				((e[i + 1] as number) - (e[i + 4] as number)) * sy,
				((e[i + 2] as number) - (e[i + 5] as number)) * sz,
			);
		lines.setAttribute("along", new THREE.BufferAttribute(along, 1));
		const pen = this.pen.clone();
		// Copies of a material get uniforms of their own, and these are the same for all of them.
		Object.assign(pen.uniforms, this.given);
		if (/Bark/.test((o.material as THREE.Material).name)) (pen.uniforms.uStrength as THREE.IUniform).value = BRANCHES;
		this.drawing.add(pen);
		const x = new THREE.LineSegments(lines, pen);
		this.place(x, 2);
		to.push(x);
	}

	private trail(dt: number) {
		for (const pen of this.drawing) {
			const u = pen.uniforms.uDrawn as THREE.IUniform<number>;
			u.value = Math.min(1, u.value + dt / 0.9);
			if (u.value === 1) this.drawing.delete(pen);
		}
		const until = performance.now() + SPELL;
		while (performance.now() < until) {
			this.work ??= this.todo.shift()?.();
			if (!this.work) return;
			if (this.work.next().done) this.work = undefined;
		}
	}

	/** The players come and go, and change shape with distance, so look at who is out there each time. */
	private follow() {
		for (const p of this.people.values()) p.visible = false;
		this.from.traverseVisible((o) => {
			if (!(o instanceof THREE.SkinnedMesh)) return;
			const m = o.material as THREE.Material;
			if (!m.colorWrite || m.transparent || !/^M_(Skin|Shirt|Trousers|Headwear|Pads|Shoes|Boots)/.test(m.name)) return;
			let p = this.people.get(o);
			if (!p) {
				p = new THREE.SkinnedMesh(o.geometry, this.body);
				p.bind(o.skeleton, o.bindMatrix);
				p.frustumCulled = false;
				p.matrixAutoUpdate = false;
				p.renderOrder = 1;
				this.people.set(o, p);
				this.scene.add(p);
			}
			p.visible = true;
			p.matrixWorld.copy(o.matrixWorld);
			p.bindMatrixInverse.copy(o.bindMatrixInverse);
		});
	}

	render(renderer: THREE.WebGLRenderer, eye: THREE.PerspectiveCamera, dt: number) {
		this.time += dt;
		this.trail(Math.min(dt, 0.1));
		const { x, y } = renderer.getDrawingBufferSize(new THREE.Vector2());
		if (this.target.width !== x || this.target.height !== y) this.target.setSize(x, y);
		this.given.uTall.value = y;
		this.given.uPulse.value = this.waves ? (this.time % 18) * 15 - 40 : -99;
		this.from.updateMatrixWorld();
		eye.updateMatrixWorld();
		for (const { from, to } of this.copies)
			for (const x of to) {
				x.visible = from.visible;
				x.matrixWorld.copy(from.matrixWorld);
			}
		this.follow();
		const { autoClear } = renderer;
		const was = renderer.getClearColor(new THREE.Color());
		const alpha = renderer.getClearAlpha();
		renderer.setRenderTarget(this.target);
		renderer.setClearColor(new THREE.Color().setRGB(0.0273, 0.0745, 0.051, THREE.LinearSRGBColorSpace), 1);
		renderer.clear();
		renderer.autoClear = false;
		renderer.render(this.scene, eye);
		renderer.setRenderTarget(null);
		renderer.render(this.quad, eye);
		renderer.setClearColor(was, alpha);
		renderer.autoClear = autoClear;
	}

	dispose() {
		for (const { to } of this.copies)
			for (const x of to) {
				if (x instanceof THREE.LineSegments) {
					x.geometry.dispose();
					(x.material as THREE.Material).dispose();
				}
			}
		for (const m of [this.solid, this.floor, this.pen, this.body, this.chalk, this.quad.material as THREE.Material])
			m.dispose();
		this.quad.geometry.dispose();
		this.target.dispose();
	}
}
