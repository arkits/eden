import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { damp, Rng, type Vec3 } from "../core/math.ts";
import { type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import { crowdSides, VENUES, type VenueId } from "../data/venues.ts";
import { discard } from "./discard.ts";
import { CAST, LIGHT, type People, SKIN } from "./people.ts";
import type { Quality } from "./quality.ts";
import { type Seats, Spectators } from "./spectators.ts";

type Chances = [clip: string, weight: number][];

/** What people do at each level of excitement. */
const CALM: Chances = [
	["sit_idle", 30],
	["sit_lean", 22],
	["sit_fold", 13],
	["sit_talk", 13],
	["sit_drink", 5],
	["sit_point", 5],
	["sit_phone", 5],
	["sit_clap", 3],
	["stand_idle", 0.7],
];
const KEEN: Chances = [
	["sit_clap", 46],
	["sit_cheer", 13],
	["sit_point", 8],
	["sit_lean", 9],
	["sit_phone", 6],
	["stand_applaud", 7],
	["stand_clap", 5],
	["sit_talk", 4],
	["sit_idle", 6],
];
const WILD: Chances = [
	["stand_wave", 24],
	["stand_jump", 15],
	["stand_roar", 12],
	["stand_fist", 14],
	["stand_clap", 14],
	["stand_applaud", 8],
	["sit_cheer", 8],
	["sit_phone", 6],
];
const GUTTED: Chances = [
	["sit_head", 34],
	["stand_head", 22],
	["sit_fold", 14],
	["sit_lean", 16],
	["sit_idle", 14],
];
const PROPS: Chances = [
	["stand_flag", 34],
	["stand_card", 34],
	["stand_scarf", 18],
	["stand_horn", 14],
];

/** Who comes to each ground, by index in the cast. Jerseys, shirts, kurtas, children. */
const MIX: Record<VenueId, number[]> = {
	lords: [8, 13, 13, 2, 8, 10, 6, 8, 3, 9, 7, 6, 5, 9, 4, 5],
	mcg: [13, 8, 12, 3, 7, 7, 9, 13, 4, 8, 12, 5, 6, 8, 7, 6],
	gully: [5, 10, 9, 16, 2, 7, 9, 5, 12, 10, 5, 7, 1, 9, 7, 12],
	newlands: [11, 9, 10, 4, 7, 8, 9, 11, 4, 9, 12, 7, 8, 9, 6, 6],
	colosseum: [11, 12, 10, 6, 7, 8, 7, 11, 5, 9, 11, 7, 6, 9, 5, 6],
	marine: [9, 9, 9, 6, 3, 8, 8, 10, 5, 7, 8, 2, 4, 7, 4, 4],
	shalimar: [8, 9, 8, 13, 1, 6, 7, 9, 12, 8, 5, 8, 0, 7, 3, 4],
};
/** Replica shirts: always in team colours. */
const JERSEYS = [0, 7, 10, 14];
const CLOTH =
	"#efe9dc #d9d2c2 #8d5349 #3c4a62 #b89b63 #6b5868 #4a4b50 #a08470 #f3f0e8 #66817d #92a2b0 #7a8265 #c9b7a0 #2f3a44 #f4f4f2 #b9bbbd #85888c #26282c #1c1e22".split(
		" ",
	);
const TROUSERS = "#33425c #4d6284 #2b2e36 #b7a78a #7d8794 #e6e1d6 #5a4c40 #1f2530".split(" ");

/** Far pictures: one cell per person, view, clip and moment. */
const CELL = [40, 60] as const;
const BOX = { w: 1.3, h: 1.95, low: -0.5 };
const VIEWS = [0, Math.PI / 4];
const MOMENTS = 3;
/** Clips with a picture of their own. The rest borrow one. */
const DRAWN =
	"sit_idle sit_lean sit_fold sit_talk sit_clap sit_cheer sit_phone sit_head stand_idle stand_clap stand_wave stand_fist stand_jump stand_flag stand_card stand_scarf".split(
		" ",
	);
const BORROW: Record<string, string> = {
	sit_point: "sit_talk",
	sit_drink: "sit_idle",
	stand_horn: "stand_idle",
	stand_roar: "stand_wave",
	stand_applaud: "stand_clap",
	stand_head: "stand_idle",
};
/** Flags and scarves need more room, so their pictures are taken from further back. */
const ZOOM: Record<string, number> = { stand_flag: 1.5, stand_card: 1.3, stand_scarf: 1.25 };

export interface CrowdLight {
	ambient: THREE.Color;
	sun: THREE.Color;
	dir: THREE.Vector3;
	flood: THREE.Color;
	haze: THREE.Color;
	hazeAmount: number;
}

/**
 * Tens of thousands of spectators. Each decides for themselves what to do from how exciting the match
 * is. Seats that are large in the picture get an animated model; the rest are small pictures of the
 * same people doing the same things, drawn once when the ground loads.
 */
export class Crowd {
	readonly group = new THREE.Group();
	private readonly seats: Seats;
	private readonly near?: Spectators;
	private readonly people: People;
	private readonly state: THREE.InstancedBufferAttribute;
	private readonly sun: THREE.InstancedBufferAttribute;
	private readonly next: Float32Array;
	private readonly fan: Uint8Array;
	private readonly rng = new Rng(4021);
	private cursor = 0;
	private time = 0;
	private excitement = 0.15;
	private target = 0.15;
	private hold = 0;
	private wave = -1;
	private upset = 0;
	/** Which supporters have something to shout about: 1 home, -1 visitors, 0 everyone. */
	private happy = 0;
	private readonly visitor: Uint8Array;
	private flipped = 1;
	private readonly table: Record<"calm" | "keen" | "wild" | "gutted" | "props", { clip: number[]; sum: number[] }>;
	private readonly uniforms = {
		uTime: { value: 0 },
		uTurn: { value: 1 },
		uColour: { value: null as THREE.Texture | null },
		uShape: { value: null as THREE.Texture | null },
		uLight: { value: new THREE.Color() },
		uSunDir: { value: new THREE.Vector3(0, 1, 0) },
		uSun: { value: new THREE.Color() },
		uFlood: { value: new THREE.Color() },
		fogColor: { value: new THREE.Color() },
		uHaze: { value: 0 },
	};

	constructor(where: Float32Array, people: People, venue: VenueId, sides: Sides, quality: Quality, light: CrowdLight) {
		this.people = people;
		const rng = new Rng(77);
		const rows: number[] = [];
		const occupancy = 0.965 * quality.crowd;
		for (let i = 0; i < where.length; i += 4) if (rng.chance(occupancy)) rows.push(i);
		const n = rows.length;
		const s: Seats = {
			count: n,
			seat: new Float32Array(n * 4),
			tint: new Float32Array(n * 6),
			rand: new Float32Array(n * 3),
			who: new Uint8Array(n),
			size: new Float32Array(n),
			flip: new Int8Array(n),
			sun: new Uint8Array(n).fill(255),
			act: new Uint8Array(n),
			was: new Uint8Array(n),
			since: new Float32Array(n).fill(-9),
			pace: new Float32Array(n),
		};
		this.seats = s;
		this.next = new Float32Array(n);
		this.fan = new Uint8Array(n);
		this.visitor = new Uint8Array(n);
		const table = (c: Chances) => {
			let t = 0;
			const sum = c.map(([, w]) => (t += w));
			return { clip: c.map(([k]) => people.clip.get(k) as number), sum: sum.map((x) => x / t) };
		};
		this.table = {
			calm: table(CALM),
			keen: table(KEEN),
			wild: table(WILD),
			gutted: table(GUTTED),
			props: table(PROPS),
		};
		const mix = MIX[venue];
		const total = mix.reduce((a, b) => a + b, 0);
		const [home, away] = crowdSides(venue, sides);
		const neutral = !VENUES[venue].home.includes(home);
		const c = new THREE.Color();
		const hsl = { h: 0, s: 0, l: 0 };
		/** Cloth in a stand looks paler than the same shirt out in the middle. */
		const faded = (colour: string, keep: number) => {
			c.set(colour).getHSL(hsl);
			// Royal blue washes out to sky blue. Paled at the same hue it turns lilac in the sun.
			if (hsl.h > 0.56 && hsl.h < 0.7) hsl.h -= 0.045;
			return c.setHSL(hsl.h, hsl.s * keep, hsl.l);
		};
		const colours = (id: TeamId) => {
			const { primary, secondary, print } = TEAMS[id];
			return print ? ([secondary, primary] as const) : ([primary, secondary] as const);
		};
		const hosts = colours(home),
			guests = colours(away);
		rows.forEach((r, k) => {
			s.seat.set(where.subarray(r, r + 4), k * 4);
			const x = where[r] as number;
			const z = where[r + 2] as number;
			// Away fans sit together in one block.
			const angle = Math.atan2(x, z);
			const visitors = neutral ? x < 0 : angle > 1.9 && angle < 2.4;
			const [shirt, trim] = visitors ? guests : hosts;
			let pick = rng.next() * total;
			let who = 0;
			while (who < CAST - 1 && pick >= (mix[who] as number)) pick -= mix[who++] as number;
			s.who[k] = who;
			s.rand.set([rng.next(), rng.next(), rng.next()], k * 3);
			s.size[k] = (who >= 14 ? 0.8 : who >= 9 ? 0.93 : 0.985) + rng.gauss() * 0.03;
			s.pace[k] = 0.85 + rng.next() * 0.3;
			this.visitor[k] = visitors ? 1 : 0;
			this.fan[k] = rng.chance(visitors ? 0.09 : 0.05) ? 1 : 0;
			// Nobody waves a card with the number back to front.
			s.flip[k] = this.fan[k] || rng.chance(0.5) ? 1 : -1;
			// Neighbours lean and turn a little differently.
			s.seat[k * 4 + 3] = (s.seat[k * 4 + 3] as number) + rng.gauss() * 0.1;
			const roll = rng.next();
			if (JERSEYS.includes(who) || this.fan[k])
				faded(roll < 0.86 ? shirt : trim, 0.62 + rng.gauss() * 0.08).offsetHSL(
					rng.gauss() * 0.014,
					0,
					rng.gauss() * 0.055,
				);
			else if (roll < 0.14) faded(shirt, 0.45).offsetHSL(rng.gauss() * 0.02, 0, 0.04 + rng.gauss() * 0.06);
			else c.set(rng.pick(CLOTH)).offsetHSL(rng.gauss() * 0.015, 0, rng.gauss() * 0.05);
			s.tint.set([c.r, c.g, c.b], k * 6);
			const dress = who >= 9 && who <= 13 && who !== 10;
			c.set(dress && roll < 0.6 ? rng.pick(CLOTH) : rng.pick(TROUSERS)).offsetHSL(0, 0, rng.gauss() * 0.04);
			s.tint.set([c.r, c.g, c.b], k * 6 + 3);
			s.act[k] = s.was[k] = this.draw("calm", rng.next());
			this.next[k] = rng.next() * 7;
		});

		const u = this.uniforms;
		u.uLight.value.copy(light.ambient);
		u.uSun.value.copy(light.sun);
		u.uSunDir.value.copy(light.dir);
		u.uFlood.value.copy(light.flood);
		u.fogColor.value.copy(light.haze);
		u.uHaze.value = light.hazeAmount;

		// Picture row and hidden flag. Both change while playing.
		this.state = new THREE.InstancedBufferAttribute(new Uint8Array(n * 2), 2).setUsage(
			THREE.DynamicDrawUsage,
		) as THREE.InstancedBufferAttribute;
		this.sun = new THREE.InstancedBufferAttribute(s.sun, 1, true);
		this.group.add(this.pictures());
		if (quality.fans)
			this.near = new Spectators(
				people,
				s,
				this.hidden,
				() => {
					for (let i = 0; i < n; i++) (this.state.array as Uint8Array)[i * 2 + 1] = this.hidden[i] as number;
					this.state.needsUpdate = true;
				},
				quality.fans,
				quality.lodBias,
				u,
			);
		if (this.near) this.group.add(this.near.group);
		for (let i = 0; i < n; i++) this.show(i);
	}
	private readonly hidden = new Uint8Array(65536);
	/** The far pictures. */
	private drawn?: THREE.WebGLRenderTarget;

	private draw(t: keyof Crowd["table"], roll: number): number {
		const { clip, sum } = this.table[t];
		const k = sum.findIndex((x) => roll < x);
		return clip[k < 0 ? clip.length - 1 : k] as number;
	}

	/** The row of pictures for what someone is doing. */
	private readonly pictureOf: number[] = [];
	private show(i: number) {
		(this.state.array as Uint8Array)[i * 2] = this.pictureOf[this.seats.act[i] as number] as number;
	}

	private pictures(): THREE.Mesh {
		const { people, seats: s, uniforms } = this;
		for (const c of people.clips) this.pictureOf.push(Math.max(0, DRAWN.indexOf(BORROW[c.name] ?? c.name)));
		const g = new THREE.InstancedBufferGeometry();
		const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
		g.index = plane.index;
		g.setAttribute("position", plane.getAttribute("position"));
		g.setAttribute("uv", plane.getAttribute("uv"));
		g.setAttribute("aSeat", new THREE.InstancedBufferAttribute(s.seat, 4));
		const tint = new THREE.InstancedInterleavedBuffer(s.tint, 6);
		g.setAttribute("aMain", new THREE.InterleavedBufferAttribute(tint, 3, 0));
		g.setAttribute("aOther", new THREE.InterleavedBufferAttribute(tint, 3, 3));
		const build = new Float32Array(s.count * 4);
		for (let i = 0; i < s.count; i++)
			build.set(
				[
					s.who[i] as number,
					(s.size[i] as number) * (s.flip[i] as number),
					s.rand[i * 3] as number,
					s.pace[i] as number,
				],
				i * 4,
			);
		g.setAttribute("aBuild", new THREE.InstancedBufferAttribute(build, 4));
		g.setAttribute("aState", this.state);
		g.setAttribute("aSun", this.sun);
		g.instanceCount = s.count;
		const drawn = DRAWN.map((d) => people.clips[people.clip.get(d) as number] as People["clips"][number]);
		const mat = new THREE.ShaderMaterial({
			uniforms: {
				...uniforms,
				uSeconds: { value: drawn.map((d) => d.seconds) },
				uZoom: { value: DRAWN.map((d) => ZOOM[d] ?? 1) },
			},
			vertexShader: /* glsl */ `
				attribute vec4 aSeat, aBuild;
				attribute vec3 aMain, aOther;
				attribute vec2 aState;
				attribute float aSun;
				uniform float uTime, uTurn, uSeconds[${DRAWN.length}], uZoom[${DRAWN.length}];
				varying vec2 vUv;
				varying vec3 vMain, vOther, vRight, vFwd, vSeat;
				varying float vDist, vUp, vSun, vMirror;
				void main() {
					// Someone modelled in full is sitting here instead.
					if (aState.y > 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
					vec3 seat = vec3(aSeat.x * uTurn, aSeat.y, aSeat.z * uTurn);
					float yaw = aSeat.w + (uTurn < 0.0 ? 3.14159265 : 0.0);
					int clip = int(aState.x + 0.5);
					vec3 to = cameraPosition - seat;
					float facing = atan(to.x, to.z);
					float d = mod(facing - yaw + 3.14159265, 6.2831853) - 3.14159265;
					float side = step(0.39, abs(d));
					float mirror = side > 0.5 ? step(d, 0.0) : step(aBuild.y, 0.0);
					vFwd = vec3(sin(facing), 0.0, cos(facing));
					vRight = vec3(vFwd.z, 0.0, -vFwd.x);
					float size = abs(aBuild.y), zoom = uZoom[clip];
					float up = (${BOX.low.toFixed(2)} + uv.y * ${BOX.h.toFixed(2)}) * zoom + (zoom - 1.0) * 0.5;
					vec3 world = seat + vec3(sin(yaw), 0.0, cos(yaw)) * 0.12
						+ (vRight * position.x * ${BOX.w.toFixed(2)} * zoom + vec3(0.0, up, 0.0)) * size;
					float t = fract(uTime * aBuild.w / uSeconds[clip] + aBuild.z);
					float row = float(clip) * ${MOMENTS.toFixed(1)} + floor(t * ${MOMENTS.toFixed(1)});
					vec2 q = vec2(mix(uv.x, 1.0 - uv.x, mirror), uv.y);
					vUv = vec2((aBuild.x * 2.0 + side + q.x) / ${(CAST * 2).toFixed(1)}, (row + q.y) / ${(DRAWN.length * MOMENTS).toFixed(1)});
					vMirror = 1.0 - 2.0 * mirror;
					vMain = aMain;
					vOther = aOther;
					vUp = up * size;
					vSun = aSun;
					vSeat = seat;
					vec4 mv = viewMatrix * vec4(world, 1.0);
					vDist = -mv.z;
					gl_Position = projectionMatrix * mv;
				}`,
			fragmentShader: /* glsl */ `
				${LIGHT}
				uniform sampler2D uColour, uShape;
				varying vec2 vUv;
				varying vec3 vMain, vOther, vRight, vFwd, vSeat;
				varying float vDist, vUp, vSun, vMirror;
				void main() {
					vec4 a = texture2D(uColour, vUv);
					if (a.a < 0.4) discard;
					vec4 b = texture2D(uShape, vUv) / a.a;
					vec3 c = a.rgb / a.a;
					c *= c * mix(vec3(1.0), vMain, b.z) * mix(vec3(1.0), vOther, b.w);
					vec2 xy = (b.xy * 2.0 - 1.0) * vec2(vMirror, 1.0);
					vec3 n = normalize(vRight * xy.x + vec3(0.0, xy.y, 0.0) + vFwd * sqrt(max(0.02, 1.0 - dot(xy, xy))));
					gl_FragColor = vec4(lightPerson(c, n, vUp, vSun, vSeat, vDist), 1.0);
				}`,
		});
		const mesh = new THREE.Mesh(g, mat);
		mesh.frustumCulled = false;
		return mesh;
	}

	/** Take the far pictures. Needed once, before the first frame. */
	bake(renderer: THREE.WebGLRenderer) {
		const { people } = this;
		const cols = CAST * VIEWS.length;
		const rows = DRAWN.length * MOMENTS;
		const [w, h] = [cols * CELL[0], rows * CELL[1]];
		const smooth = new THREE.WebGLRenderTarget(w, h, { count: 2, samples: 4 });
		const target = new THREE.WebGLRenderTarget(w, h, {
			count: 2,
			depthBuffer: false,
			generateMipmaps: true,
			minFilter: THREE.LinearMipmapLinearFilter,
			magFilter: THREE.LinearFilter,
		});
		const mat = new THREE.ShaderMaterial({
			glslVersion: THREE.GLSL3,
			uniforms: people.uniforms(),
			side: THREE.DoubleSide,
			vertexShader: /* glsl */ `
				#define attribute in
				#define varying out
				${SKIN}
				attribute vec4 aCell, aShot;
				varying vec2 vUv;
				varying vec3 vN, vMask;
				void main() {
					mat4 m = skin(aShot.x);
					float s = sin(-aShot.y), c = cos(aShot.y);
					mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
					vec3 p = turn * ((m * vec4(position, 1.0)).xyz - vec3(0.0, 0.0, 0.12));
					vN = turn * mat3(m) * normal;
					vUv = uv;
					vMask = aMask;
					vec2 q = vec2(p.x / (${BOX.w.toFixed(2)} * aShot.z) + 0.5, ((p.y - (aShot.z - 1.0) * 0.5) / aShot.z - ${BOX.low.toFixed(2)}) / ${BOX.h.toFixed(2)});
					// Stay inside the cell: an arm that reaches out of the picture is pressed against its edge.
					q = clamp(q, 0.02, 0.98);
					gl_Position = vec4((aCell.xy + q * aCell.zw) * 2.0 - 1.0, -p.z * 0.2, 1.0);
				}`,
			fragmentShader: /* glsl */ `
				#define varying in
				layout(location = 0) out vec4 oColour;
				layout(location = 1) out vec4 oShape;
				uniform sampler2D uMap;
				varying vec2 vUv;
				varying vec3 vN, vMask;
				void main() {
					vec3 c = texture(uMap, vUv, -0.7).rgb * mix(0.3, 1.0, vMask.b);
					oColour = vec4(sqrt(c), 1.0);
					vec3 n = normalize(vN);
					oShape = vec4(n.xy * 0.5 + 0.5, vMask.rg);
				}`,
		});
		const scene = new THREE.Scene();
		const add = (src: THREE.BufferGeometry, cast: number[], only?: string[]) => {
			const cell: number[] = [];
			const shot: number[] = [];
			for (const who of cast)
				VIEWS.forEach((view, v) => {
					DRAWN.forEach((d, i) => {
						if (only && !only.includes(d)) return;
						const c = people.clips[people.clip.get(d) as number] as People["clips"][number];
						for (let k = 0; k < MOMENTS; k++) {
							cell.push((who * 2 + v) / cols, (i * MOMENTS + k) / rows, 1 / cols, 1 / rows);
							shot.push(c.row + ((k + 0.5) / MOMENTS) * c.frames, view, ZOOM[d] ?? 1, 0);
						}
					});
				});
			const g = people.instanced(src);
			g.setAttribute("aCell", new THREE.InstancedBufferAttribute(new Float32Array(cell), 4));
			g.setAttribute("aShot", new THREE.InstancedBufferAttribute(new Float32Array(shot), 4));
			g.instanceCount = cell.length / 4;
			const m = new THREE.Mesh(g, mat);
			m.frustumCulled = false;
			scene.add(m);
		};
		const all = Array.from({ length: CAST }, (_, i) => i);
		for (const i of all) add(people.person(i, 1), [i]);
		add(people.prop("flag"), all, ["stand_flag"]);
		add(people.prop("scarf"), all, ["stand_scarf"]);
		add(
			people.prop("four"),
			all.filter((i) => i % 2 === 0),
			["stand_card"],
		);
		add(
			people.prop("six"),
			all.filter((i) => i % 2 === 1),
			["stand_card"],
		);
		const was = renderer.getRenderTarget();
		const clear = renderer.getClearColor(new THREE.Color());
		const alpha = renderer.getClearAlpha();
		const mapping = renderer.toneMapping;
		renderer.toneMapping = THREE.NoToneMapping;
		renderer.setClearColor(0x000000, 0);
		renderer.setRenderTarget(smooth);
		renderer.clear();
		renderer.render(scene, new THREE.Camera());
		// The samples behind smooth edges take 180 MB, and stay for as long as the target does. Keep a plain copy.
		const copy = new FullScreenQuad(
			new THREE.ShaderMaterial({
				glslVersion: THREE.GLSL3,
				depthTest: false,
				depthWrite: false,
				uniforms: { tColour: { value: smooth.textures[0] }, tShape: { value: smooth.textures[1] } },
				vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
				fragmentShader: /* glsl */ `
					layout(location = 0) out vec4 oColour;
					layout(location = 1) out vec4 oShape;
					uniform sampler2D tColour, tShape;
					void main() {
						oColour = texelFetch(tColour, ivec2(gl_FragCoord.xy), 0);
						oShape = texelFetch(tShape, ivec2(gl_FragCoord.xy), 0);
					}`,
			}),
		);
		renderer.setRenderTarget(target);
		copy.render(renderer);
		copy.material.dispose();
		copy.dispose();
		smooth.dispose();
		renderer.setRenderTarget(was);
		renderer.setClearColor(clear, alpha);
		renderer.toneMapping = mapping;
		discard(scene);
		this.drawn = target;
		this.uniforms.uColour.value = target.textures[0] as THREE.Texture;
		this.uniforms.uShape.value = target.textures[1] as THREE.Texture;
		// Without models nobody needs the big textures again.
		if (!this.near) {
			people.map.dispose();
			people.normalMap.dispose();
		}
	}

	dispose() {
		this.drawn?.dispose();
		this.people.bones.dispose();
	}

	/** Work out which seats the sun or floodlights reach. `lit` answers for a point, 0-1. */
	shade(lit: (x: number, y: number, z: number) => number) {
		const { seat, count, sun } = this.seats;
		for (let i = 0; i < count; i++)
			sun[i] = 255 * lit(seat[i * 4] as number, (seat[i * 4 + 1] as number) + 0.75, seat[i * 4 + 2] as number);
		this.sun.needsUpdate = true;
	}

	/** Lift the crowd to `level` (0-1.2) for a while, then let it settle. */
	excite(level: number, seconds: number) {
		this.target = Math.max(this.target, level);
		this.hold = Math.max(this.hold, seconds);
	}
	/** Whose moment it is. The other side's supporters put their heads in their hands. */
	favour(home: boolean, seconds: number) {
		this.happy = home ? 1 : -1;
		this.upset = seconds;
	}
	/** Someone with a reason to cheer near a point, and well inside a group of them: the middle of their chest. */
	supporter(p: Vec3): THREE.Vector3 {
		const { seat, count } = this.seats;
		const happy: THREE.Vector3[] = [];
		for (let i = 0; i < count; i++) {
			if (this.upset > 0 && (this.visitor[i] ? -1 : 1) !== this.happy) continue;
			const at = new THREE.Vector3().fromArray(seat, i * 4);
			happy.push(at.set(at.x * this.flipped, at.y, at.z * this.flipped));
		}
		const best = new THREE.Vector3(p.x, p.y, p.z);
		const nearest = () => {
			const gap = happy.map((h) => h.distanceToSquared(best));
			best.copy(happy[gap.indexOf(gap.reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY))] ?? best);
		};
		nearest();
		// The nearest may be at the edge of their block. Step towards the middle of those around.
		for (let k = 0; k < 2; k++) {
			const near = happy.filter((h) => h.distanceToSquared(best) < 100);
			best.set(0, 0, 0);
			for (const h of near) best.addScaledVector(h, 1 / near.length);
			nearest();
		}
		best.y += 1;
		return best;
	}
	/** The whole ground turns round when the bowling changes ends. */
	turn(far: boolean) {
		const u = this.uniforms;
		u.uTurn.value = this.flipped = far ? -1 : 1;
		u.uSunDir.value.set(-u.uSunDir.value.x, u.uSunDir.value.y, -u.uSunDir.value.z);
	}
	/** Swap in models wherever people are large in the picture. */
	frame(cam: THREE.PerspectiveCamera, height: number) {
		this.near?.update(this.time, this.flipped, cam, height);
	}
	startWave() {
		if (this.wave < 0) this.wave = 0;
	}

	update(dt: number, base: number) {
		this.time += dt;
		this.uniforms.uTime.value = this.time;
		this.hold -= dt;
		this.upset -= dt;
		if (this.hold <= 0) this.target = base;
		this.excitement = damp(this.excitement, this.target, this.target > this.excitement ? 5 : 0.7, dt);
		if (this.wave >= 0) {
			this.wave += dt / 13;
			if (this.wave > 2) this.wave = -1;
		}
		this.decide(dt);
	}

	/** Everyone gets a turn to think about three times a second. */
	private decide(dt: number) {
		const s = this.seats;
		const { clips } = this.people;
		const share = Math.min(s.count, Math.ceil(s.count * Math.min(dt, 0.1) * 3.2));
		let changed = false;
		for (let q = 0; q < share; q++) {
			const i = this.cursor;
			this.cursor = (i + 1) % s.count;
			const r1 = s.rand[i * 3] as number;
			const r3 = s.rand[i * 3 + 2] as number;
			let mood = this.excitement + (r1 - 0.5) * 0.55;
			let quick = false;
			const side = this.visitor[i] ? -1 : 1;
			const sad = this.upset > 0 && side !== this.happy;
			if (this.upset > 0 && !sad) mood += 0.25 + (side < 0 ? 0.5 : 0);
			if (this.wave >= 0) {
				const a = Math.atan2((s.seat[i * 4] as number) * this.flipped, (s.seat[i * 4 + 2] as number) * this.flipped);
				const d = a / 6.28318 + 0.5 - this.wave + 0.5;
				if (Math.abs(d - Math.floor(d) - 0.5) < 0.035 && r3 < 0.93) {
					mood = 1.4;
					quick = true;
				}
			}
			const now = clips[s.act[i] as number] as (typeof clips)[number];
			const tier = sad && r3 < 0.55 ? "gutted" : mood > 0.78 ? "wild" : mood > 0.44 ? "keen" : ("calm" as const);
			const standing = now.stand && !/idle|head/.test(now.name);
			const wrong =
				tier === "wild"
					? !standing && !/cheer|phone/.test(now.name)
					: tier === "keen"
						? false
						: tier === "gutted"
							? !/head|fold|lean/.test(now.name)
							: standing;
			// Nobody reacts at the same instant.
			if (this.time < (this.next[i] as number) && !(wrong && (quick || this.rng.chance(0.42)))) continue;
			let clip = this.draw(tier, this.rng.next());
			if (quick) clip = this.people.clip.get("stand_wave") as number;
			else if (this.fan[i] && mood > 0.2 && !sad) clip = this.draw("props", s.rand[i * 3 + 1] as number);
			this.next[i] = this.time + (tier === "calm" ? 4 + this.rng.next() * 11 : 2 + this.rng.next() * 3.5);
			if (clip === s.act[i]) continue;
			s.was[i] = s.act[i] as number;
			s.act[i] = clip;
			s.since[i] = this.time;
			this.show(i);
			changed = true;
		}
		if (changed) this.state.needsUpdate = true;
	}
}
