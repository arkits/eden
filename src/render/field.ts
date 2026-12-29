import * as THREE from "three";
import { clamp, Rng } from "../core/math.ts";
import type { VenueId } from "../data/venues.ts";
import { ROPE_X, ROPE_Z } from "../sim/ballistics.ts";
import { NOISE, TURF } from "./glsl.ts";
import { sideWalls, street } from "./gully.ts";
import type { Quality } from "./quality.ts";
import { ADS, canvas, canvasTexture, PITCH_L, PITCH_W, pitchTextures, SOIL, type TurfTextures } from "./textures.ts";
import { wornTexture } from "./worn.ts";

const CIRCLE = 27.4;
/** Pixels across the piece of pitch redrawn for one mark. The longest, a footmark, is 52. */
const PATCH = 64;
const AT = new THREE.Vector2();
/** Adverts on the rope, by place in boards.webp. */
const ROPE_ADS = [0, 5, 8, 3, 2, 9, 4, 1];
/** The sun is far stronger than the lamps. This keeps pale soil from burning out by day, most of all where it is palest. */
const SUNLIT: Record<VenueId, number> = {
	marine: 0.74,
	shalimar: 0.84,
	lords: 0.84,
	mcg: 0.6,
	gully: 0.84,
	newlands: 0.84,
	colosseum: 0.78,
};
/** Colour of the grass at each ground against the shared mix. */
const SWARD: Record<Exclude<VenueId, "gully">, [number, number, number]> = {
	marine: [0.95, 1, 1.02],
	shalimar: [1.12, 1, 0.94],
	lords: [1.1, 0.98, 0.98],
	mcg: [0.94, 0.95, 0.9],
	newlands: [1.06, 1.05, 0.9],
	colosseum: [0.93, 1.07, 0.99],
};
/** How much the trodden parts of the outfield show. Lush, rested grounds hide it and dry ones do not. */
const TREAD: Record<Exclude<VenueId, "gully">, number> = {
	marine: 0.85,
	shalimar: 1.15,
	lords: 0.75,
	mcg: 0.8,
	newlands: 1,
	colosseum: 0.7,
};

function ellipseDisc(rx: number, rz: number, seg: number) {
	const g = new THREE.CircleGeometry(1, seg);
	g.rotateX(-Math.PI / 2);
	g.scale(rx, 1, rz);
	return g;
}

/** How worn each strip of the square is, 0-1, from -X to +X. Above a half its footholes have been repaired. */
export const STRIPS: Record<Exclude<VenueId, "gully">, number[]> = {
	marine: [0.1, 0.36, 0.78, 0.3, 0.14, 0.58, 0.24],
	shalimar: [0.4, 0.66, 0.45, 0.4, 0.88, 0.3, 0.42],
	lords: [0.22, 0.44, 0.16, 0.3, 0.6, 0.3, 0.72],
	mcg: [0.05, 0.85, 0.12, 0.2, 0.08, 0.56, 0.05],
	newlands: [0.32, 0.12, 0.62, 0.3, 0.38, 0.74, 0.2],
	colosseum: [0.08, 0.28, 0.57, 0.3, 0.14, 0.54, 0.11],
};

/** Sponsor mark painted on the outfield, stretched along the pitch for the end-on cameras. */
function paintedLogo() {
	const [c, g] = canvas(1024, 512);
	g.fillStyle = "#fff";
	g.textAlign = "center";
	g.textBaseline = "middle";
	g.font = 'italic 800 400px "Barlow Condensed", sans-serif';
	g.fillText("EDEN", 512, 276);
	return canvasTexture(c, false);
}

export class Field {
	readonly group = new THREE.Group();
	readonly textures: TurfTextures;
	private blades?: THREE.InstancedMesh;
	private pitchSurface?: {
		map: THREE.CanvasTexture;
		ctx: CanvasRenderingContext2D;
		width: number;
		height: number;
		/** Marks drawn on the canvas that the graphics card has not seen yet: the middle of each, in pixels. */
		fresh: [number, number][];
		/** A piece of the canvas big enough for one mark. */
		patch: THREE.CanvasTexture;
		stamps: number;
	};
	private readonly uniforms = {
		uMow: { value: 0 },
		uFloodlit: { value: false },
		uDew: { value: 0 },
		uSward: { value: new THREE.Vector3(1, 1, 1) },
		uStrips: { value: [] as number[] },
		uClay: { value: new THREE.Color() },
		uWorn: { value: null as THREE.Texture | null },
		uTread: { value: 1 },
		uGrass: { value: null as THREE.Texture | null },
		uLogo: { value: null as THREE.Texture | null },
		uCenter: { value: new THREE.Vector2() },
		uBladeR: { value: 9 },
		uTime: { value: 0 },
	};

	constructor(
		venue: VenueId,
		quality: Quality,
		turf: TurfTextures,
		boards: THREE.Texture,
		night: boolean,
		streetBrick?: THREE.MeshStandardMaterial,
	) {
		this.textures = turf;
		for (const t of Object.values(turf)) t.anisotropy = quality.anisotropy;
		if (venue === "gully") {
			const { mat, surface } = street(quality.anisotropy, this.uniforms.uDew, night);
			this.pitchSurface = { ...surface, fresh: [], patch: canvasTexture(canvas(PATCH, PATCH)[0]) };
			const road = new THREE.Mesh(new THREE.PlaneGeometry(96, 108).rotateX(-Math.PI / 2), mat);
			road.receiveShadow = true;
			this.group.add(road, sideWalls(streetBrick), this.litter(true));
			return;
		}
		this.uniforms.uMow.value = venue === "marine" || venue === "lords" || venue === "mcg" ? 1 : 0;
		this.uniforms.uFloodlit.value = night;
		this.uniforms.uSward.value.set(...SWARD[venue]);
		this.uniforms.uStrips.value = STRIPS[venue];
		this.uniforms.uClay.value.set(`rgb(${SOIL[venue].base.join(",")})`).multiplyScalar(night ? 1 : SUNLIT[venue]);
		this.uniforms.uWorn.value = wornTexture(quality.anisotropy);
		this.uniforms.uTread.value = TREAD[venue];
		this.uniforms.uGrass.value = turf.grass;
		this.uniforms.uLogo.value = paintedLogo();

		const lawn = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0, envMapIntensity: 0.35 });
		lawn.normalMap = turf.grassNormal;
		lawn.normalScale.set(0.9, 0.9);
		lawn.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.uniforms);
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vW;")
				.replace("#include <uv_vertex>", "#include <uv_vertex>\nvNormalMapUv = position.xz * 0.72;")
				.replace(
					"#include <project_vertex>",
					"#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;",
				);
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					`#include <common>\nvarying vec3 vW;\nuniform sampler2D uGrass, uLogo;\nuniform float uDew;\n${NOISE}${TURF}`,
				)
				.replace(
					"#include <map_fragment>",
					/* glsl */ `
					// Two rotated scales hide the tile. Mipmaps fade both to nothing in the distance.
					vec3 g1 = texture2D(uGrass, vW.xz * 0.72).rgb * 2.0;
					vec3 g2 = texture2D(uGrass, mat2(0.8, 0.6, -0.6, 0.8) * vW.xz * 0.19).rgb * 2.0;
					vec3 turf = eTurf(vW.xz, cameraPosition.xz - vW.xz, 1.0) * g1 * mix(vec3(1.0), g2, 0.55);
					// The popping crease is painted right across the square. Older pitches keep their fading lines.
					vec2 sq = abs(vW.xz);
					vec2 px = max(fwidth(vW.xz), 1e-4);
					if (sq.x < 10.7 && sq.y > 8.6 && sq.y < 11.5) {
						float worn = eWear(vW.xz);
						vec2 at = vec2(abs(vW.x - floor(vW.x / STRIP + 0.5) * STRIP), sq.y);
						// Distances to each line, across it. All are 5 cm wide, and fade where that is less than a pixel.
						vec4 off = abs(vec4(at.y - 8.84, at.y - 10.06, at.x - 1.32, at.x - 0.89));
						vec4 line = (1.0 - smoothstep(vec4(0.02), vec4(0.03) + px.yyxx, off)) * min(vec4(1.0), 0.05 / px.yyxx);
						float old = step(0.28, worn) * (0.2 + 0.35 * worn) * smoothstep(0.2, 0.6, eNoise(vW.xz * 3.1));
						float white = max(line.x * (0.3 + 0.3 * eNoise(vW.xz * vec2(1.7, 0.4))),
							max(line.y * step(at.x, 1.34), line.z * step(8.84, at.y) * step(at.y, 11.2)) * old);
						turf = mix(turf, vec3(0.62), white);
						turf = mix(turf, vec3(0.05, 0.09, 0.32), line.w * step(8.84, at.y) * step(at.y, 9.5) * old);
					}
					// Logos off to the sides, clear of the batter in the main shot, two readable from each end. Thin
					// paint: it takes the mowing pattern from the grass, and blades show through.
					vec2 l = vec2(0.5 - (abs(vW.x) - 16.5) * sign(vW.x) * sign(vW.z) / 11.0, (abs(vW.z) - 29.0) / 12.5 + 0.5);
					if (l.x > 0.0 && l.x < 1.0 && l.y > 0.0 && l.y < 1.0) {
						float ink = texture2D(uLogo, l).a * clamp(0.1 + 0.62 * g1.g * mix(1.0, g2.g, 0.5), 0.0, 1.0) * 0.62;
						turf = mix(turf, vec3(0.34, 0.36, 0.33) + turf * 0.7, ink);
					}
					diffuseColor.rgb = turf;`,
				)
				// Blades scatter light; seen flat, a lawn must not shine like a tabletop — except under night dew.
				.replace(
					"#include <lights_fragment_end>",
					/* glsl */ `#include <lights_fragment_end>
					float eDew = uDew * smoothstep(0.15, 0.85, 1.0 - saturate(dot(normal, normalize(vViewPosition)))) * (0.6 + 0.4 * eNoise(vW.xz * 2.4));
					// Dew sits on the leaning blades, so it brings out the mown bands, and feet knock it off.
					eDew *= clamp(1.0 + eBand * 1.5, 0.4, 1.6) * (1.0 - 0.6 * eTrod);
					reflectedLight.directSpecular *= 0.22 + eDew * 0.95;
					reflectedLight.indirectSpecular *= 0.4 + eDew * 0.7;`,
				);
		};
		const ground = new THREE.Mesh(ellipseDisc(72.6, 76.6, 160), lawn);
		ground.receiveShadow = true;
		this.group.add(ground);
		this.group.add(this.pitch(venue, quality, turf, night), this.rope(boards), this.circle(), this.litter());
		if (quality.blades) this.group.add(this.makeBlades(quality.blades));
	}

	private pitch(venue: VenueId, quality: Quality, turf: TurfTextures, night: boolean) {
		const { map, normal, canvas: pitchCanvas, ctx } = pitchTextures(venue);
		this.pitchSurface = {
			map,
			ctx,
			width: pitchCanvas.width,
			height: pitchCanvas.height,
			fresh: [],
			patch: canvasTexture(canvas(PATCH, PATCH)[0]),
			stamps: 0,
		};
		map.anisotropy = normal.anisotropy = quality.anisotropy;
		const mat = new THREE.MeshStandardMaterial({
			map,
			normalMap: normal,
			roughness: 0.86,
			transparent: true,
			envMapIntensity: 0.4,
			polygonOffset: true,
			polygonOffsetFactor: -2,
			polygonOffsetUnits: -2,
		});
		mat.normalScale.set(0.8, 0.8);
		if (!night) mat.color.setScalar(SUNLIT[venue]);
		mat.onBeforeCompile = (s) => {
			s.uniforms.uGrass = { value: turf.grass };
			s.uniforms.uClay = { value: turf.clay };
			s.uniforms.uClayN = { value: turf.clayNormal };
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying vec2 vP;")
				.replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = (modelMatrix * vec4(position, 1.0)).xz;");
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					`#include <common>\nvarying vec2 vP;\nuniform sampler2D uGrass, uClay, uClayN;\n${NOISE}`,
				)
				.replace(
					"#include <map_fragment>",
					/* glsl */ `#include <map_fragment>
					diffuseColor.rgb *= texture2D(uClay, vP * 0.8).rgb * 2.0 * mix(1.0, texture2D(uClay, vP.yx * 0.23).g * 2.0, 0.6);
					// Blades from the square lean over the edge of the cut strip.
					vec2 e = vec2(1.56, 11.5) - abs(vP) + (eFbm(vP * 1.7) - 0.5) * 0.07;
					float tuft = texture2D(uGrass, vP * 0.72).g;
					diffuseColor.a = smoothstep(-0.05, 0.06, min(e.x, e.y) - (tuft - 0.35) * 0.16);`,
				)
				.replace(
					"#include <normal_fragment_maps>",
					/* glsl */ `#include <normal_fragment_maps>
					vec2 cn = texture2D(uClayN, vP * 0.8).xy * 2.0 - 1.0;
					normal = normalize(normal + (tbn[0] * cn.x + tbn[1] * cn.y) * 0.7);`,
				);
		};
		const g = new THREE.PlaneGeometry(PITCH_W, PITCH_L);
		g.rotateX(-Math.PI / 2);
		// Texture V runs from the bowler's end to the striker's.
		const uv = g.getAttribute("uv") as THREE.BufferAttribute;
		for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i));
		const mesh = new THREE.Mesh(g, mat);
		mesh.position.y = 0.006;
		mesh.receiveShadow = true;
		mesh.renderOrder = 1;
		return mesh;
	}

	private rope(boards?: THREE.Texture) {
		// Individual padded wedges with rounded shoulders, crimped ends and a
		// recessed seam. Map a complete ad to each, facing the pitch, four alike in a row.
		const count = 208;
		const pos: number[] = [],
			uv: number[] = [],
			idx: number[] = [],
			colors: number[] = [];
		const profile = [
			[-0.16, 0, 0],
			[-0.155, 0.035, 0.06],
			[-0.045, 0.19, 0.94],
			[-0.023, 0.2, 1],
			[0.023, 0.2, 1],
			[0.045, 0.19, 0.94],
			[0.155, 0.035, 0.06],
			[0.16, 0, 0],
		];
		for (let i = 0; i < count; i++) {
			for (const t of [0, 0.018, 0.5, 0.982, 1]) {
				const seam = t === 0 || t === 1;
				const a = ((i + t) / count) * Math.PI * 2;
				const x = Math.cos(a) * ROPE_X,
					z = Math.sin(a) * ROPE_Z;
				const nx = Math.cos(a) * ROPE_Z,
					nz = Math.sin(a) * ROPE_X;
				const scale = (seam ? 0.89 : 1) / Math.hypot(nx, nz);
				for (const [k, [o, y, v]] of profile.entries()) {
					const b = pos.length / 3;
					pos.push(x + nx * scale * o, y * (seam ? 0.87 : 1), z + nz * scale * o);
					uv.push(((ROPE_ADS[Math.floor(i / 4) % ROPE_ADS.length] as number) + 0.01 + t * 0.98) / ADS, 1 - v);
					const tone = seam ? 0.21 : 0.64 + y * 1.8;
					if (boards) colors.push(tone, tone, tone);
					else if (i % 2) colors.push(tone * 0.85, tone * 0.34, tone * 0.035);
					else colors.push(tone * 0.87, tone * 0.81, tone * 0.66);
					if (t > 0 && k > 0) {
						const prev = b - profile.length;
						idx.push(prev - 1, prev, b - 1, prev, b, b - 1);
					}
				}
			}
		}
		const geo = new THREE.BufferGeometry();
		geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
		geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
		geo.setIndex(idx);
		geo.computeVertexNormals();
		const mesh = new THREE.Mesh(
			geo,
			new THREE.MeshStandardMaterial({
				map: boards ?? null,
				vertexColors: true,
				roughness: 0.72,
				side: THREE.DoubleSide,
			}),
		);
		mesh.castShadow = mesh.receiveShadow = true;
		return mesh;
	}

	private circle() {
		const spots: [number, number][] = [];
		const step = 4.57;
		const straight = 10.06;
		const per = 2 * Math.PI * CIRCLE + 4 * straight;
		const n = Math.round(per / step);
		for (let i = 0; i < n; i++) {
			let d = (i / n) * per;
			const arc = Math.PI * CIRCLE;
			if (d < arc) spots.push([Math.cos(d / CIRCLE) * CIRCLE, straight + Math.sin(d / CIRCLE) * CIRCLE]);
			else if (d < arc + 2 * straight) spots.push([-CIRCLE, straight - (d - arc)]);
			else if (d < 2 * arc + 2 * straight) {
				d -= arc + 2 * straight;
				spots.push([-Math.cos(d / CIRCLE) * CIRCLE, -straight - Math.sin(d / CIRCLE) * CIRCLE]);
			} else spots.push([CIRCLE, -straight + (d - 2 * arc - 2 * straight)]);
		}
		const g = new THREE.CylinderGeometry(0.09, 0.09, 0.012, 16);
		const m = new THREE.InstancedMesh(
			g,
			new THREE.MeshStandardMaterial({ color: 0xf5f5f0, roughness: 0.7 }),
			spots.length,
		);
		const M = new THREE.Matrix4();
		spots.forEach(([x, z], i) => {
			m.setMatrixAt(i, M.makeTranslation(x, 0.01, z));
		});
		return m;
	}
	/** Scraps of paper and tape blown in from the stands. More of them lie out by the rope. */
	private litter(street = false) {
		const rng = new Rng(311);
		const count = 64;
		const g = new THREE.PlaneGeometry(1, 1, 2, 1).rotateX(-Math.PI / 2);
		// A crease down the middle, so that the two halves catch the light differently.
		const p = g.getAttribute("position");
		for (let i = 0; i < p.count; i++) p.setY(i, Math.abs(p.getX(i)) * 0.35);
		const m = new THREE.InstancedMesh(
			g.toNonIndexed(),
			new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, flatShading: true }),
			count,
		);
		const M = new THREE.Matrix4();
		const c = new THREE.Color();
		for (let i = 0; i < count; i++) {
			const a = rng.next() * Math.PI * 2;
			const r = 0.42 + 0.6 * Math.sqrt(rng.next());
			const size = rng.range(0.03, 0.08);
			M.makeRotationY(rng.next() * Math.PI).scale(new THREE.Vector3(size, size, size * rng.range(0.5, 1)));
			if (street) M.setPosition((i % 2 ? 1 : -1) * r * 6.9, 0.012, rng.range(-22, 22));
			else M.setPosition(Math.cos(a) * r * 70, 0.012, Math.sin(a) * r * 74);
			m.setMatrixAt(i, M);
			m.setColorAt(i, c.set(rng.pick(["#d8d6cc", "#bfbdb2", "#e4e3dc", "#a89878", "#8fa3ad"])));
		}
		m.receiveShadow = true;
		return m;
	}

	/** Real blades in a patch that follows the camera's subject. They stay fixed to the world as it moves. */
	private makeBlades(count: number) {
		const g = new THREE.BufferGeometry();
		// Three bent blades per tuft.
		const p: number[] = [];
		for (let b = 0; b < 3; b++) {
			const a = b * 2.1;
			const cx = Math.cos(a) * 0.012;
			const cz = Math.sin(a) * 0.012;
			const px = Math.cos(a + 1.5) * 0.0021;
			const pz = Math.sin(a + 1.5) * 0.0021;
			const tx = cx + Math.cos(a) * 0.011;
			const tz = cz + Math.sin(a) * 0.011;
			p.push(cx - px, 0, cz - pz, cx + px, 0, cz + pz, tx, 1, tz);
		}
		g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
		const nrm = new Array(9).fill([0, 1, 0]).flat();
		g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
		const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide, envMapIntensity: 0.35 });
		mat.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.uniforms);
			s.vertexShader = s.vertexShader
				.replace(
					"#include <common>",
					`#include <common>\nuniform vec2 uCenter; uniform float uBladeR, uTime; varying vec3 vTurf; varying float vH;\n${NOISE}${TURF}`,
				)
				.replace(
					"#include <begin_vertex>",
					/* glsl */ `
					vec2 seed = vec2(eHash(vec2(float(gl_InstanceID) * 0.731, 1.7)), eHash(vec2(3.1, float(gl_InstanceID) * 0.377)));
					float R2 = uBladeR * 2.0;
					vec2 at = mod(seed * R2 - uCenter, R2) - uBladeR + uCenter;
					float ang = eHash(at) * 6.283;
					float fall = 1.0 - smoothstep(uBladeR * 0.55, uBladeR, distance(at, uCenter));
					float onPitch = step(abs(at.x), 1.62) * step(abs(at.y), 11.6);
					float h = (0.014 + 0.016 * eHash(at + 3.0)) * fall * (1.0 - onPitch) * (1.0 - 0.8 * eWear(at));
					vec3 transformed = position;
					transformed.xz = mat2(cos(ang), sin(ang), -sin(ang), cos(ang)) * transformed.xz * (h > 0.0 ? 1.0 : 0.0);
					transformed.y *= h;
					transformed.x += position.y * sin(uTime * 1.6 + at.x * 1.3 + at.y) * 0.002;
					transformed.xz += at;
					vH = position.y;
					// The colour takes far longer than the rest, so only for blades that show.
					vec4 spot = projectionMatrix * viewMatrix * vec4(at.x, 0.0, at.y, 1.0);
					float edge = spot.w + 0.05 * (1.0 + max(projectionMatrix[0][0], projectionMatrix[1][1]));
					vTurf = vec3(0.0);
					if (h > 0.0 && max(abs(spot.x), abs(spot.y)) < edge) vTurf = eTurf(at, cameraPosition.xz - at, 1.0);`,
				);
			s.fragmentShader = s.fragmentShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vTurf; varying float vH;")
				.replace("#include <map_fragment>", "diffuseColor.rgb = vTurf * (0.5 + vH * 0.95);")
				// Both faces take the light of the lawn they stand in.
				.replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);")
				.replace(
					"#include <lights_fragment_end>",
					"#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.3; reflectedLight.indirectSpecular *= 0.3;",
				);
		};
		const mesh = new THREE.InstancedMesh(g, mat, count);
		const I = new THREE.Matrix4();
		for (let i = 0; i < count; i++) mesh.setMatrixAt(i, I);
		mesh.frustumCulled = false;
		mesh.receiveShadow = true;
		this.blades = mesh;
		return mesh;
	}

	/** Stamp a progressive ball-bounce scuff or bowler landing footmark onto the pitch strip. */
	scuffPitch(x: number, z: number, kind: "bounce" | "footmark" = "bounce") {
		const s = this.pitchSurface;
		if (!this.group.visible || !s || s.stamps > 480) return;
		if (Math.abs(x) > PITCH_W * 0.48 || Math.abs(z) > PITCH_L * 0.48) return;
		const px = (x / PITCH_W + 0.5) * s.width;
		const py = (z / PITCH_L + 0.5) * s.height;
		const { ctx } = s;
		ctx.save();
		ctx.translate(px, py);
		if (kind === "bounce") {
			ctx.fillStyle = "rgba(88, 70, 48, 0.24)";
			ctx.beginPath();
			ctx.ellipse(0, 0, 5.5, 11.5, 0, 0, Math.PI * 2);
			ctx.fill();
			ctx.fillStyle = "rgba(226, 214, 188, 0.16)";
			ctx.beginPath();
			ctx.ellipse(0, 5, 3.5, 6.5, 0, 0, Math.PI * 2);
			ctx.fill();
		} else {
			ctx.fillStyle = "rgba(96, 78, 56, 0.14)";
			ctx.beginPath();
			ctx.ellipse(0, 0, 12, 26, ((s.stamps % 5) - 2) * 0.08, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
		s.stamps++;
		s.fresh.push([px, py]);
	}

	/** Send only the ground around each new mark. The whole canvas takes long enough to miss a few frames. */
	private sendMarks(renderer: THREE.WebGLRenderer) {
		const s = this.pitchSurface;
		if (!s?.fresh.length) return;
		const { patch, map } = s;
		const c = patch.image as HTMLCanvasElement;
		const g = c.getContext("2d") as CanvasRenderingContext2D;
		for (const [x, y] of s.fresh) {
			const left = Math.round(clamp(x - PATCH / 2, 0, s.width - PATCH));
			const top = Math.round(clamp(y - PATCH / 2, 0, s.height - PATCH));
			g.globalCompositeOperation = "copy";
			g.drawImage(s.ctx.canvas, -left, -top);
			// The picture is stored upside down if it is flipped.
			AT.set(left, map.flipY ? s.height - top - PATCH : top);
			renderer.copyTextureToTexture(patch, map, null, AT);
		}
		s.fresh.length = 0;
	}

	/** 0-1 evening dew sheen across the outfield grass. */
	setDew(dew: number) {
		this.uniforms.uDew.value = Math.max(0, Math.min(1, dew));
	}

	/** Grow the blade patch around the spot in view. A wide or high camera does not need it. */
	update(time: number, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer) {
		this.uniforms.uTime.value = time;
		this.sendMarks(renderer);
		if (!this.blades) return;
		const near = camera.position.y < 4.5;
		this.blades.visible = near;
		if (!near) return;
		const dir = camera.getWorldDirection(new THREE.Vector3());
		const r = camera.position.y < 1.2 ? 4 : 6.5;
		this.uniforms.uBladeR.value = r;
		const l = Math.hypot(dir.x, dir.z) || 1;
		this.uniforms.uCenter.value.set(
			camera.position.x + (dir.x / l) * r * 0.8,
			camera.position.z + (dir.z / l) * r * 0.8,
		);
	}

	dispose() {
		this.uniforms.uLogo.value?.dispose();
		this.pitchSurface?.map.dispose();
		this.uniforms.uWorn.value?.dispose();
	}
}
