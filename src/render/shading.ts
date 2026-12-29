import * as THREE from "three";
import { NOISE } from "./glsl.ts";

/** Bones the cloth shader reads, by index in the shared skeleton. */
export interface FoldBones {
	hips: number;
	chest: number;
	armL: number;
	armR: number;
	thighL: number;
	thighR: number;
	shinL: number;
	shinR: number;
}

/** Cloth lit at a grazing angle picks up a soft edge from the nap of the knit. */
const NAP = /* glsl */ `
	float eEdge = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
	outgoingLight += (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * eEdge * 0.3;
	#include <opaque_fragment>`;

const sampled = "texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0";
/**
 * The cloth maps keep the tilt of the surface in red and green, and in blue how open each point is to the
 * sky: the inside of a fold is dark. The third part of the normal follows from the other two.
 */
const FOLDS = /* glsl */ `
	// From across the ground a pixel takes in much of a fold, and the light and dark sides of it cancel out. Deepen the
	// folds a little as they shrink, by the share of the map a pixel covers.
	float eFar = smoothstep(0.0013, 0.0055, length(fwidth(vNormalMapUv)));
	vec2 eTilt = (eNap.xy * 2.0 - 1.0) * (1.0 + 0.4 * eFar);
	// Light reaches into a fold by bouncing off its sides, so bright cloth keeps its colour there and dark cloth goes dark.
	float eOpen = mix(0.42, 1.0, smoothstep(0.15, 1.0, eNap.z));
	diffuseColor.rgb *= eOpen / (1.0 - (0.85 - 0.6 * eFar) * diffuseColor.rgb * (1.0 - eOpen));`;
const FOLD_NORMAL = "vec3(eTilt, sqrt(max(0.05, 1.0 - dot(eTilt, eTilt))))";
function foldedNormal(expr: string) {
	const chunk = THREE.ShaderChunk.normal_fragment_maps;
	if (!chunk.includes(`vec3 mapN = ${sampled};`)) throw new Error("three's normal map chunk has changed");
	return chunk.replace(`vec3 mapN = ${sampled};`, `vec3 mapN = ${expr};`);
}

/**
 * Folds follow the body. The vertex stage reads how far the arms are raised, the trunk is twisted or the
 * knees are bent straight from the skeleton, and the pixel stage swaps in the drape for that pose. Nothing
 * is set per player, so a whole side shares one material.
 */
export function cloth(
	m: THREE.MeshStandardMaterial,
	part: "shirt" | "trousers",
	bones: FoldBones,
	tex: { raise?: THREE.Texture; twist?: THREE.Texture; bend?: THREE.Texture; masks: THREE.Texture },
	dirt: THREE.IUniform<number> = { value: 0 },
) {
	const shirt = part === "shirt";
	m.onBeforeCompile = (s) => {
		s.uniforms.tFoldA = { value: shirt ? tex.raise : tex.bend };
		if (shirt) s.uniforms.tFoldB = { value: tex.twist };
		s.uniforms.tMasks = { value: tex.masks };
		s.uniforms.uDirt = dirt;
		const b = (i: number) => `mat3(getBoneMatrix(${i.toFixed(1)}))`;
		s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec4 vFold;").replace(
			"#include <skinbase_vertex>",
			`#include <skinbase_vertex>
				#ifdef USE_SKINNING
				${
					shirt
						? `vec3 eUp = normalize(${b(bones.chest)} * vec3(0.0, 1.0, 0.0));
				vec3 eArmL = normalize(${b(bones.armL)} * vec3(0.661, -0.750, -0.009));
				vec3 eArmR = normalize(${b(bones.armR)} * vec3(-0.661, -0.750, -0.009));
				vec3 eHip = normalize(${b(bones.hips)} * vec3(0.0, 0.0, 1.0));
				vec3 eChest = normalize(${b(bones.chest)} * vec3(0.0, 0.0, 1.0));
				vFold = vec4(smoothstep(-0.15, 0.85, dot(eArmL, eUp)), smoothstep(-0.15, 0.85, dot(eArmR, eUp)),
					smoothstep(0.12, 0.75, length(cross(eHip, eChest))), 0.0);`
						: `vec3 eDown = normalize(${b(bones.hips)} * vec3(0.0, -1.0, 0.0));
				vec3 eTL = normalize(${b(bones.thighL)} * vec3(0.0, -1.0, 0.0));
				vec3 eTR = normalize(${b(bones.thighR)} * vec3(0.0, -1.0, 0.0));
				vec3 eSL = normalize(${b(bones.shinL)} * vec3(0.0, -1.0, 0.0));
				vec3 eSR = normalize(${b(bones.shinR)} * vec3(0.0, -1.0, 0.0));
				vFold = vec4(smoothstep(0.05, 0.9, max(1.0 - dot(eTL, eDown), 1.0 - dot(eSL, eTL))),
					smoothstep(0.05, 0.9, max(1.0 - dot(eTR, eDown), 1.0 - dot(eSR, eTR))), 0.0, 0.0);`
				}
				#else
				vFold = vec4(0.0);
				#endif`,
		);
		const base = "texture2D(normalMap, vNormalMapUv).xyz";
		s.fragmentShader = s.fragmentShader
			.replace(
				"#include <common>",
				`#include <common>\nvarying vec4 vFold;\nuniform sampler2D tFoldA, tMasks;\nuniform float uDirt;\n${shirt ? "uniform sampler2D tFoldB;" : ""}\n${NOISE}`,
			)
			.replace(
				"#include <map_fragment>",
				/* glsl */ `#include <map_fragment>
				float eStain = 0.0;
				if (uDirt > 0.005) {
					vec2 dUv = vNormalMapUv;
					float patchN = eFbm(dUv * vec2(7.5, 9.5) + vec2(1.7, 3.1));
					float streakN = eNoise(dUv * vec2(16.0, 4.5));
					float zone = ${
						shirt
							? "smoothstep(0.18, 0.72, 1.0 - dUv.y) * (0.45 + 0.55 * abs(dUv.x - 0.5) * 2.0)"
							: "smoothstep(0.12, 0.78, 1.0 - dUv.y) * (0.55 + 0.45 * sin(dUv.y * 9.0))"
					};
					eStain = smoothstep(0.38, 0.78, patchN * 0.75 + streakN * 0.35) * zone * uDirt * 0.68;
					vec3 scuff = mix(vec3(0.20, 0.27, 0.11), vec3(0.32, 0.25, 0.16), smoothstep(0.35, 0.75, streakN));
					diffuseColor.rgb = mix(diffuseColor.rgb, scuff, eStain);
				}`,
			)
			.replace(
				"#include <roughnessmap_fragment>",
				`#include <roughnessmap_fragment>
				// Knitted cotton and polyester are matt. The map only varies it a little from thread to thread.
				roughnessFactor = clamp(0.94 + (roughnessFactor - 0.73) * 0.4 + eStain * 0.18, 0.0, 1.0);`,
			)
			.replace(
				"#include <normal_fragment_maps>",
				shirt
					? `vec3 eMask = texture2D(tMasks, vNormalMapUv).rgb;
				vec3 eNap = mix(${base}, texture2D(tFoldA, vNormalMapUv).xyz, clamp(eMask.r * vFold.x + eMask.g * vFold.y, 0.0, 1.0));
				eNap = mix(eNap, texture2D(tFoldB, vNormalMapUv).xyz, vFold.z * 0.85);
				${FOLDS}
				${foldedNormal(FOLD_NORMAL)}`
					: `float eBend = vNormalMapUv.x < 0.5 ? vFold.x : vFold.y;
				vec3 eNap = mix(${base}, texture2D(tFoldA, vNormalMapUv).xyz, eBend);
				${FOLDS}
				${foldedNormal(FOLD_NORMAL)}`,
			)
			.replace("#include <opaque_fragment>", NAP);
	};
	m.customProgramCacheKey = () => `cloth-${part}`;
}

/** Places on the sheet the pads and gloves share, in pixels: SHEETS in tools/players/gear/geometry.py. */
const PAD_SHEET = {
	size: 2048,
	/** What shows between the rolls of a pad and on the backs of the gloves. */
	white: [590, 1890, 210, 158],
	lining: [912, 0, 428, 1350],
} as const;
/**
 * The bed of a pad shares its white with the gloves, and shines through between the rolls as bright specks. Move it to
 * the lining, which takes the team's colour and stays dark.
 */
export function lineBed(uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
	const { size, white, lining } = PAD_SHEET;
	for (let i = 0; i < uv.count; i++) {
		const [u, t] = [(uv.getX(i) * size - white[0]) / white[2], (uv.getY(i) * size - white[1]) / white[3]];
		if (u < 0 || u > 1 || t < 0 || t > 1) continue;
		uv.setXY(i, (lining[0] + u * lining[2]) / size, (lining[1] + t * lining[3]) / size);
	}
}

/**
 * Pads have the team's colour on the canes, wings, lining, knee rolls and straps, picked by their place on the sheet,
 * because the gloves on it stay white. So do the piping and strap edges: thin white parts sparkle from the main camera.
 *
 * Leather takes dye duller than cloth does, which keeps pads apart from trousers of the same colour. From the main
 * camera a roll is a few pixels wide, so the shade in the seams beside it is drawn from how far across it a pixel is.
 */
const PADS = /* glsl */ `
	vec2 eSheet = vMapUv * 2048.0;
	float ePad = eSheet.y < 1350.0 && (eSheet.x < 1340.0 || eSheet.y < 432.0) ? 1.0 : 0.0;
	if (eSheet.x < 800.0 && eSheet.y > 1606.0 && eSheet.y < 1890.0) ePad = 0.95;
	diffuseColor.a = max(diffuseColor.a, ePad);
	float eLum = dot(uTint, vec3(0.2126, 0.7152, 0.0722));
	vec3 eDye = mix(uTint, mix(uTint, vec3(mix(eLum, 0.2, 0.5)), 0.12) * 0.95, ePad);
	// Rolls: canes below the knee, canes above it, then the three across it.
	float eAcross = eSheet.x < 444.0 ? fract(eSheet.x / 222.0) : (eSheet.x - 444.0) / 218.0;
	float eRoll = eSheet.x < 662.0 && eSheet.y < (eSheet.x < 444.0 ? 1350.0 : 620.0) ? 1.0 : 0.0;
	float eWide = fwidth(vMapUv.x) * 2048.0 / 220.0;
	if (eSheet.x > 1340.0 && eSheet.y < 216.0) {
		eAcross = eSheet.y / 216.0;
		eWide = fwidth(vMapUv.y) * 2048.0 / 216.0;
		eRoll = 1.0;
	}
	float eSeam = (1.0 - smoothstep(0.0, 0.17 + 0.5 * min(eWide, 0.5), min(eAcross, 1.0 - eAcross))) * eRoll;
	float eShade = 1.0 - eSeam * mix(0.45, 0.8, smoothstep(0.04, 0.2, eWide));
	if (eSheet.x > 912.0 && eSheet.x < 1340.0 && eSheet.y < 1350.0) eShade = 0.4;
	diffuseColor.rgb *= mix(vec3(1.0), eDye, diffuseColor.a) * eShade;
	diffuseColor.a = 1.0;`;

/** Team colour on the masked parts of the equipment. The mask is in the base colour's alpha. */
export function teamTint(m: THREE.MeshStandardMaterial, tint: THREE.Color, pads: boolean) {
	m.onBeforeCompile = (s) => {
		s.uniforms.uTint = { value: tint };
		s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 uTint;").replace(
			"#include <map_fragment>",
			`#include <map_fragment>
			${
				pads
					? PADS
					: `diffuseColor.rgb *= mix(vec3(1.0), uTint, diffuseColor.a);
			diffuseColor.a = 1.0;`
			}`,
		);
	};
	m.customProgramCacheKey = () => (pads ? "team-tint-pads" : "team-tint");
}

/** Light scatters under skin: red creeps past the terminator, and thin edges glow against a floodlight. */
export function skin(
	m: THREE.MeshStandardMaterial,
	tense?: { map: THREE.Texture; shapes: string[] },
	sweat: THREE.IUniform<number> = { value: 0 },
) {
	const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
	const line = "reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );";
	if (!chunk.includes(line)) throw new Error("three's lighting chunk has changed");
	const lights = chunk.replace(
		line,
		`vec3 eWrap = vec3(0.42, 0.17, 0.10);
		float eNL = dot(geometryNormal, directLight.direction);
		vec3 eScatter = pow(saturate((eNL + eWrap) / (1.0 + eWrap)), 1.0 + eWrap) / (1.0 + eWrap * 0.6);
		float eBack = pow(saturate(dot(geometryViewDir, -directLight.direction)), 5.0) * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 2.0);
		reflectedLight.directDiffuse += (eScatter + vec3(0.5, 0.12, 0.05) * eBack) * directLight.color * diffuseBRDF * (1.0 - F);`,
	);
	m.onBeforeCompile = (s) => {
		s.uniforms.uSweat = sweat;
		s.fragmentShader = s.fragmentShader
			.replace("#include <common>", "#include <common>\nuniform float uSweat;")
			.replace("#include <lights_physical_pars_fragment>", lights)
			// The tone curve washes bright skin out towards white. Deepen it to begin with.
			.replace(
				"#include <map_fragment>",
				"#include <map_fragment>\ndiffuseColor.rgb = pow(diffuseColor.rgb, vec3(1.02, 1.12, 1.24));",
			)
			.replace(
				"#include <roughnessmap_fragment>",
				/* glsl */ `#include <roughnessmap_fragment>
				if (uSweat > 0.005) {
					#ifdef USE_MAP
						float eGlisten = 0.68 + 0.32 * sin(vMapUv.x * 53.0) * cos(vMapUv.y * 61.0);
					#else
						float eGlisten = 0.85;
					#endif
					roughnessFactor = max(0.18, roughnessFactor * (1.0 - uSweat * 0.34 * eGlisten));
				}`,
			);
		if (!tense) return;
		// Tendons, veins and the edges of the muscles come up as the arm works.
		s.uniforms.tTense = { value: tense.map };
		const on = (name: string) => `morphTargetInfluences[${tense.shapes.indexOf(name)}]`;
		const arm = (side: string) => `max(${on(`grip_${side}`)}, 0.55 * ${on(`flex_${side}`)})`;
		s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying float vTense;").replace(
			"#include <begin_vertex>",
			`#include <begin_vertex>
			#ifdef USE_MORPHTARGETS
			vTense = clamp(position.x > 0.0 ? ${arm("L")} : ${arm("R")}, 0.0, 1.0);
			#else
			vTense = 0.0;
			#endif`,
		);
		s.fragmentShader = s.fragmentShader
			.replace("#include <common>", "#include <common>\nvarying float vTense;\nuniform sampler2D tTense;")
			.replace(
				"#include <normal_fragment_maps>",
				foldedNormal(
					"mix(texture2D(normalMap, vNormalMapUv).xyz, texture2D(tTense, vNormalMapUv).xyz, vTense) * 2.0 - 1.0",
				),
			);
	};
	m.customProgramCacheKey = () => (tense ? "skin-tense" : "skin");
}

/**
 * Hair: a stretched highlight along the strand, and a little light through the edges. `soft` lets each strand cover
 * a part of the pixel, for pictures with several samples a pixel. Without it a lock seen from afar is a solid chip, so
 * other pictures draw it twice from close up: `solid`, the heart of each strand, then `fringe`, the rest blended over it.
 * `hard` draws all of it at once, for lashes and heads far away.
 */
export function hair(m: THREE.MeshStandardMaterial, pass: "soft" | "hard" | "solid" | "fringe") {
	const cut = pass === "solid" || pass === "fringe" ? Math.min(0.8, m.alphaTest * 1.5) : m.alphaTest;
	m.alphaToCoverage = pass === "soft";
	if (pass === "fringe") {
		// The backs of locks on the far side are lit from the wrong way, and blended they fleck the rest.
		m.side = THREE.FrontSide;
		m.alphaTest = 0;
		m.transparent = true;
		m.depthWrite = false;
	} else if (pass === "solid") m.alphaTest = cut;
	else if (pass === "soft") {
		// How much of the pixel is covered goes out as alpha. Keep it from staying in the picture, which is solid.
		m.blending = THREE.CustomBlending;
		m.blendSrc = THREE.OneFactor;
		m.blendDst = THREE.ZeroFactor;
		m.blendSrcAlpha = THREE.ZeroFactor;
		m.blendDstAlpha = THREE.OneFactor;
	}
	m.onBeforeCompile = (s) => {
		s.fragmentShader = s.fragmentShader
			// Locks are lit by the way the head faces, whichever side of the strip shows. Turned round they came out black.
			.replace(
				"#include <normal_fragment_begin>",
				THREE.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"),
			)
			.replace(
				"#include <alphatest_fragment>",
				`#ifdef ALPHA_TO_COVERAGE
				// Shifted about from pixel to pixel and lock to lock, as strips that cover the same samples hide each other.
				float eGrain = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(vMapUv * 7.0) * 3.0, vec2(0.06711056, 0.00583715))));
				diffuseColor.a = saturate((diffuseColor.a - alphaTest) * (alphaTest > 0.45 ? 2.2 : 1.25) + 0.46 + (eGrain - 0.5) * 0.24);
				if (diffuseColor.a < 0.1) discard;
			#else
				${
					pass === "fringe"
						? `if (diffuseColor.a >= ${cut.toFixed(3)}) discard;
				diffuseColor.a = 0.7 * smoothstep(${(cut * 0.2).toFixed(3)}, ${cut.toFixed(3)}, diffuseColor.a);`
						: "#include <alphatest_fragment>"
				}
			#endif`,
			)
			// Deepened as the skin is, so that hair in the photograph and hair on top of it match.
			.replace(
				"#include <map_fragment>",
				"#include <map_fragment>\ndiffuseColor.rgb = pow(diffuseColor.rgb, vec3(1.02, 1.1, 1.2));",
			)
			.replace(
				"#include <opaque_fragment>",
				`float eEdge = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
			outgoingLight -= reflectedLight.indirectSpecular * vec3(0.35, 0.45, 0.6);
			outgoingLight += (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * eEdge * 0.9;
			#include <opaque_fragment>`,
			);
	};
	m.customProgramCacheKey = () => `hair-${pass}-${pass === "fringe" ? cut : ""}`;
}

/** Eyes: clear the whites and calm the brown, which the grade would otherwise push to red. */
export function eye(m: THREE.MeshStandardMaterial) {
	m.onBeforeCompile = (s) => {
		s.fragmentShader = s.fragmentShader.replace(
			"#include <map_fragment>",
			`#include <map_fragment>
			float eWhite = smoothstep(0.205, 0.235, distance(vMapUv, vec2(0.5, 0.48)));
			float eGrey = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
			diffuseColor.rgb = mix(mix(vec3(eGrey), diffuseColor.rgb, 0.5) * 0.72, mix(vec3(eGrey), diffuseColor.rgb, 0.45) * vec3(1.5, 1.45, 1.42), eWhite);
			// The upper lid and its lashes shade the top of the eye.
			diffuseColor.rgb *= mix(1.0, 0.42, smoothstep(0.43, 0.29, vMapUv.y));`,
		);
	};
	m.customProgramCacheKey = () => "eye";
}

/**
 * Shadow maps cover only the ground around the action. Shadows fade out towards the edge of that patch, so
 * they do not vanish at a line when it moves on. Changes three's own shader source, so call it before
 * anything is compiled.
 */
export function softShadowEdges() {
	const end = "return mix( 1.0, shadow, shadowIntensity );";
	const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
	if (chunk.includes("eInside")) return;
	if (!chunk.includes(end)) throw new Error("three's shadow chunk has changed");
	THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replaceAll(
		end,
		`vec2 eInside = min(shadowCoord.xy, 1.0 - shadowCoord.xy);
		return mix(1.0, shadow, shadowIntensity * smoothstep(0.0, 0.09, min(eInside.x, eInside.y)));`,
	);
}

/** Drawn into shadow maps only. One light mesh per player stands in for a dozen detailed ones. */
export const SHADOW_ONLY = new THREE.MeshBasicMaterial({ visible: false });
const hooked = new WeakSet<THREE.WebGLRenderer>();
export function shadowProxies(renderer: THREE.WebGLRenderer) {
	if (hooked.has(renderer)) return;
	hooked.add(renderer);
	const map = renderer.shadowMap as THREE.WebGLShadowMap & {
		render: (lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera) => void;
	};
	const draw = map.render;
	map.render = (lights, scene, camera) => {
		SHADOW_ONLY.visible = true;
		draw.call(map, lights, scene, camera);
		SHADOW_ONLY.visible = false;
	};
}
