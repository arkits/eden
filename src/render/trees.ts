import * as THREE from "three";
import type { Quality } from "./quality.ts";

export interface TreeSpot {
	s: string;
	p: [number, number, number];
	yaw: number;
	k: number;
	tint: [number, number, number];
}

const LEVELS = 3;
/** Height on screen in pixels above which each level is used. The last level has no limit. */
const SWITCH = [330, 95];

interface Shape {
	/** Bark and leaves for each level. */
	readonly levels: THREE.InstancedMesh[][];
	readonly height: number;
	readonly radius: number;
}
interface Tree {
	readonly shape: Shape;
	readonly matrix: THREE.Matrix4;
	readonly tint: THREE.Color;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly k: number;
	level: number;
}

/**
 * The trees round the ground. Every shape is one instanced mesh per level of detail, and the trees
 * in view are dealt out between levels by how tall they stand in the picture.
 */
export class Trees {
	readonly group = new THREE.Group();
	private readonly shapes = new Map<string, Shape>();
	private readonly trees: Tree[] = [];
	private readonly wind = { uWindTime: { value: 0 } };
	private readonly frustum = new THREE.Frustum();
	private readonly m4 = new THREE.Matrix4();
	private readonly ball = new THREE.Sphere();
	private readonly last = { pos: new THREE.Vector3(1e9, 0, 0), dir: new THREE.Vector3(), fov: 0, turn: 0, height: 0 };
	private readonly dir = new THREE.Vector3();
	private readonly bias: number;

	constructor(
		model: THREE.Object3D,
		spots: TreeSpot[],
		night: boolean,
		quality: Quality,
		haze: (m: THREE.Material) => void,
	) {
		this.bias = quality.lodBias;
		let bark: THREE.MeshStandardMaterial | undefined;
		let leaf: THREE.MeshStandardMaterial | undefined;
		model.traverse((o) => {
			const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
			if (m?.name === "M_Bark") bark ??= this.material(m, false, night, haze);
			if (m?.name === "M_Leaves") leaf ??= this.material(m, true, night, haze);
		});
		const count = new Map<string, number>();
		for (const t of spots) count.set(t.s, (count.get(t.s) ?? 0) + 1);
		for (const [name, n] of count) {
			const levels: THREE.InstancedMesh[][] = [];
			const box = new THREE.Box3();
			for (let l = 0; l < LEVELS; l++) {
				const node = model.getObjectByName(`${name}_LOD${l}`);
				if (!node) throw new Error(`trees.glb has no ${name}_LOD${l}`);
				const parts: THREE.InstancedMesh[] = [];
				node.updateWorldMatrix(true, true);
				node.traverse((o) => {
					const src = o as THREE.Mesh;
					if (!src.isMesh) return;
					const g = src.geometry;
					// Occlusion, wind and phase travel in the vertex colour, which three.js would paint with.
					const c = g.getAttribute("color");
					if (c) {
						g.deleteAttribute("color");
						g.setAttribute("aLeaf", c);
					}
					const isLeaf = (src.material as THREE.Material).name === "M_Leaves";
					const mesh = new THREE.InstancedMesh(g, isLeaf ? leaf : bark, n);
					// Vertices are quantised, so the node carries the scale.
					mesh.userData.local = src.matrixWorld.clone();
					mesh.setColorAt(0, new THREE.Color());
					mesh.count = 0;
					mesh.frustumCulled = false;
					mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
					g.computeBoundingBox();
					if (l === 0) box.union((g.boundingBox as THREE.Box3).clone().applyMatrix4(src.matrixWorld));
					parts.push(mesh);
					this.group.add(mesh);
				});
				levels.push(parts);
			}
			const r = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
			this.shapes.set(name, { levels, height: box.max.y, radius: Math.hypot(r, box.max.y / 2) });
		}
		const up = new THREE.Vector3(0, 1, 0);
		for (const t of spots) {
			const q = new THREE.Quaternion().setFromAxisAngle(up, t.yaw);
			this.trees.push({
				shape: this.shapes.get(t.s) as Shape,
				matrix: new THREE.Matrix4().compose(new THREE.Vector3(...t.p), q, new THREE.Vector3(t.k, t.k, t.k)),
				tint: new THREE.Color(...t.tint),
				x: t.p[0],
				y: t.p[1],
				z: t.p[2],
				k: t.k,
				level: -1,
			});
		}
	}

	private material(
		src: THREE.MeshStandardMaterial,
		leaves: boolean,
		night: boolean,
		haze: (m: THREE.Material) => void,
	) {
		const m = new THREE.MeshStandardMaterial({
			name: src.name,
			map: src.map,
			normalMap: src.normalMap,
			normalScale: src.normalScale.clone().multiplyScalar(leaves ? 1.4 : 1.6),
			roughness: leaves ? 0.72 : 0.95,
			metalness: 0,
			side: leaves ? THREE.DoubleSide : THREE.FrontSide,
			alphaTest: leaves ? 0.36 : 0,
			color: leaves ? new THREE.Color(1.0, 0.86, 0.8) : new THREE.Color(0.9, 0.86, 0.82),
			// Behind the stands at night only spill from the floodlights reaches them.
			envMapIntensity: night ? 0.55 : 0.8,
		});
		if (m.map) m.map.anisotropy = 4;
		m.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.wind, {
				uDirect: { value: night ? 0.3 : 1 },
				uLampUp: { value: night ? new THREE.Color(1.5, 0.86, 0.4) : new THREE.Color(0, 0, 0) },
			});
			// Centroid, as a leaf seen edge on is otherwise shaded well outside its own shape and flares.
			s.vertexShader = s.vertexShader
				.replace(
					"#include <common>",
					"#include <common>\nattribute vec3 aLeaf; uniform float uWindTime; centroid varying vec3 vLeaf;",
				)
				.replace(
					"#include <begin_vertex>",
					/* glsl */ `#include <begin_vertex>
					vLeaf = vec3(aLeaf.x, 0.0, aLeaf.z);
					#ifdef USE_INSTANCING
					{
						vec3 at = instanceMatrix[3].xyz;
						float inv = 1.0 / length(instanceMatrix[0].xyz);
						vLeaf.y = (instanceMatrix * vec4(transformed, 1.0)).y;
						// Gusts cross the ground; whole boughs lean, then single sprays shiver.
						float gust = 0.55 + 0.45 * sin(uWindTime * 0.37 + at.x * 0.021 + at.z * 0.017);
						float a = uWindTime * 1.25 + at.x * 0.31 + at.z * 0.23;
						vec3 lean = vec3(sin(a) + 0.4 * sin(a * 2.3 + 1.0), 0.18 * sin(a * 1.7), cos(a * 0.83) + 0.3 * sin(a * 2.9)) * 0.16;
						float f = aLeaf.z * 6.28318 + uWindTime * (4.2 + aLeaf.z * 2.6);
						vec3 shiver = vec3(sin(f), sin(f * 1.31 + 2.0), cos(f * 0.9)) * 0.055;
						transformed += (transpose(mat3(instanceMatrix)) * (lean + shiver) * inv) * inv * aLeaf.y * gust;
					}
					#endif`,
				);
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					"#include <common>\ncentroid varying vec3 vLeaf; uniform float uDirect; uniform vec3 uLampUp;",
				)
				.replace(
					"#include <lights_fragment_end>",
					/* glsl */ `#include <lights_fragment_end>
					{
						float ao = vLeaf.x;
						vec3 leaf = diffuseColor.rgb;
						${
							leaves
								? /* glsl */ `
						#if NUM_DIR_LIGHTS > 0
						// Light coming through the leaf from behind is bright yellow-green, and only in the outer layer.
						vec3 thin = leaf * vec3(1.25, 1.35, 0.45);
						for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
							vec3 L = directionalLights[i].direction;
							float back = saturate(-dot(normal, L) * 0.6 + 0.4);
							float glow = pow(saturate(dot(-normalize(vViewPosition), L) * 0.5 + 0.5), 4.0);
							reflectedLight.directDiffuse += directionalLights[i].color * thin * RECIPROCAL_PI * (back * 0.16 + glow * 0.5) * ao * ao;
						}
						#endif
						reflectedLight.directSpecular *= 0.07;
						reflectedLight.indirectSpecular *= 0.10;`
								: ""
						}
						reflectedLight.directDiffuse *= mix(0.08, 1.0, ao * ao) * uDirect;
						reflectedLight.indirectDiffuse *= mix(0.34, 1.0, ao);
						// Path lamps under the trees.
						reflectedLight.directDiffuse += leaf * uLampUp * exp(-max(vLeaf.y, 0.0) * 0.17) * saturate(0.55 - normal.y * 0.5) * 0.3;
					}`,
				);
			if (leaves)
				// Leaf normals already point out of the crown, so both faces of a card share them.
				s.fragmentShader = s.fragmentShader.replace(
					"#include <normal_fragment_begin>",
					THREE.ShaderChunk.normal_fragment_begin.replace(
						"float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;",
						"float faceDirection = 1.0;",
					),
				);
		};
		haze(m);
		return m;
	}

	/** For the sun's one-off depth pass, include trees behind the playing camera too. */
	shadowScene() {
		const scene = new THREE.Scene();
		for (const tree of this.trees) {
			for (const part of tree.shape.levels[0] as THREE.InstancedMesh[]) {
				const { map, alphaTest, side } = part.material as THREE.MeshStandardMaterial;
				const depth = new THREE.MeshDepthMaterial({ map, alphaTest, side, colorWrite: false });
				const caster = new THREE.Mesh(part.geometry, depth);
				caster.matrixAutoUpdate = false;
				caster.matrix.multiplyMatrices(tree.matrix, part.userData.local as THREE.Matrix4);
				scene.add(caster);
			}
		}
		return scene;
	}

	/** Deal the trees out between levels of detail. `turn` is -1 while the ground is turned round. */
	frame(cam: THREE.PerspectiveCamera, height: number, turn: number) {
		const l = this.last;
		cam.getWorldDirection(this.dir);
		if (
			l.pos.distanceToSquared(cam.position) < 0.25 &&
			l.dir.angleTo(this.dir) < 0.012 &&
			Math.abs(cam.fov / l.fov - 1) < 0.02 &&
			l.turn === turn &&
			l.height === height
		)
			return;
		l.pos.copy(cam.position);
		l.dir.copy(this.dir);
		l.fov = cam.fov;
		l.turn = turn;
		l.height = height;
		this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
		for (const s of this.shapes.values()) for (const parts of s.levels) for (const m of parts) m.count = 0;
		const scale = (height / 2 / Math.tan((cam.fov * Math.PI) / 360)) * this.bias;
		for (const t of this.trees) {
			const s = t.shape;
			const h = s.height * t.k;
			this.ball.center.set(t.x * turn, t.y + h / 2, t.z * turn);
			// A little extra, as the picture may move before the next deal.
			this.ball.radius = s.radius * t.k + 4;
			if (!this.frustum.intersectsSphere(this.ball)) continue;
			const px = (h / this.ball.center.distanceTo(cam.position)) * scale;
			// Hold on to the current level near a boundary.
			const want = px > (SWITCH[0] as number) ? 0 : px > (SWITCH[1] as number) ? 1 : 2;
			if (t.level < 0 || Math.abs(want - t.level) > 1) t.level = want;
			else if (want !== t.level) {
				const edge = SWITCH[Math.min(want, t.level)] as number;
				if (Math.abs(px / edge - 1) > 0.12) t.level = want;
			}
			for (const m of s.levels[t.level] as THREE.InstancedMesh[]) {
				m.setMatrixAt(m.count, this.m4.multiplyMatrices(t.matrix, m.userData.local as THREE.Matrix4));
				m.setColorAt(m.count, t.tint);
				m.count++;
			}
		}
		for (const s of this.shapes.values())
			for (const parts of s.levels)
				for (const m of parts) {
					m.visible = m.count > 0;
					if (!m.count) continue;
					m.instanceMatrix.needsUpdate = true;
					if (m.instanceColor) m.instanceColor.needsUpdate = true;
				}
	}

	update(dt: number) {
		this.wind.uWindTime.value += dt;
	}
}
