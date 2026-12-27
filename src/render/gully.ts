import * as THREE from "three";
import { Rng } from "../core/math.ts";
import { CREASE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { NOISE } from "./glsl.ts";
import { canvas, canvasTexture, normalFromHeight, PITCH_L, PITCH_W } from "./textures.ts";

/** Eight metres of aggregate, hairline fractures and seams left by road repairs. */
function asphalt(anisotropy: number) {
	const rng = new Rng(9581);
	const n = 1024;
	const [tile, g] = canvas(n, n);
	const pixels = g.createImageData(n, n);
	for (let i = 0; i < pixels.data.length; i += 4) {
		const tone = 128 + rng.gauss() * 22;
		pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = tone;
		pixels.data[i + 3] = 255;
	}
	g.putImageData(pixels, 0, 0);
	for (let i = 0; i < 15; i++) {
		const x = rng.range(0, n),
			y = rng.range(0, n);
		const d = rng.range(0, 2 * Math.PI);
		g.beginPath();
		g.moveTo(x, y);
		let a = x,
			b = y;
		const count = rng.range(8, 40);
		for (let j = 0; j < count; j++) {
			a += Math.cos(d) * 9 + rng.gauss() * 5;
			b += Math.sin(d) * 9 + rng.gauss() * 5;
			g.lineTo(a, b);
		}
		g.strokeStyle = "rgba(28,24,22,.42)";
		g.lineWidth = rng.range(0.65, 2.1);
		g.stroke();
	}
	const map = canvasTexture(tile, false, true);
	const normalMap = canvasTexture(normalFromHeight(tile, 0.82), false, true);
	map.anisotropy = normalMap.anisotropy = anisotropy;
	return { map, normalMap };
}

/** One continuous road through a dusty market square. Scuffs and chalk share a transparent
 * canvas so the asphalt shows through all the way from one wicket to the other. */
export function street(anisotropy: number, dew: THREE.IUniform<number>) {
	const { map, normalMap } = asphalt(anisotropy);
	const [sheet, ctx] = canvas(1024, 4096);
	const rng = new Rng(931);
	ctx.scale(sheet.width / PITCH_W, sheet.height / PITCH_L);
	ctx.translate(PITCH_W / 2, PITCH_L / 2);
	const chalk = (x: number, z: number, dx: number, dz: number, wide = false) => {
		for (let j = 0; j < 14; j++) {
			ctx.beginPath();
			const offset = rng.gauss() * 0.014;
			for (let i = 0; i <= 48; i++) {
				const off = offset + rng.gauss() * 0.004;
				ctx.lineTo(x + (dx * i) / 48 + (dz ? off : 0), z + (dz * i) / 48 + (dx ? off : 0));
			}
			ctx.lineWidth = 0.014;
			ctx.strokeStyle = wide ? "rgba(239,177,55,.48)" : "rgba(255,250,229,.58)";
			ctx.stroke();
		}
	};
	for (const e of [-1, 1]) {
		chalk(-1.82, e * CREASE_Z, 3.64, 0);
		chalk(-1.32, e * STUMPS_Z, 2.64, 0);
		for (const side of [-1, 1]) {
			chalk(side * 1.32, e * CREASE_Z, 0, e * 2.56);
			chalk(side * 0.89, e * 8.89, 0, e * 0.61, true);
		}
	}
	ctx.resetTransform();
	const marks = canvasTexture(sheet);
	marks.anisotropy = anisotropy;
	const mat = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.83, envMapIntensity: 0.5 });
	mat.normalScale.set(0.83, 0.83);
	mat.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, { uDew: dew, uChalk: { value: marks } });
		shader.vertexShader = shader.vertexShader
			.replace("#include <common>", "#include <common>\nvarying vec2 vRoad;")
			.replace("#include <uv_vertex>", "#include <uv_vertex>\nvRoad=position.xz; vNormalMapUv=vRoad/8.0;");
		shader.fragmentShader = shader.fragmentShader
			.replace(
				"#include <common>",
				`#include <common>
					varying vec2 vRoad;
					uniform sampler2D uChalk;
					uniform float uDew;
					${NOISE}`,
			)
			.replace(
				"#include <map_fragment>",
				/* glsl */ `
					vec2 p=abs(vRoad);
					vec2 px=max(fwidth(vRoad),vec2(0.001));
					float grain=texture2D(map,vRoad/8.0).r*2.0;
					float grit=texture2D(map,mat2(0.8,0.6,-0.6,0.8)*vRoad*0.39).g;
					float dust=eFbm(vRoad*0.52);
					float wear=eNoise(vRoad*0.143);
					// Resealed rectangles with ragged edges and dark tyre paths.
					vec2 cell=vRoad/vec2(3.25,5.65)+0.5;
					vec2 jitter=vec2(eHash(floor(cell)+6.0),eHash(floor(cell)-13.0));
					vec2 edge=abs(fract(cell)-0.5+(jitter-0.5)*0.29)/(0.34+0.51*jitter.yx);
					float repair=step(0.84,eHash(floor(cell)))*(1.0-smoothstep(0.41,0.44,max(edge.x,edge.y)+0.07*grit+0.09*(dust-0.48)));
					float tyres=exp(-pow(abs(abs(p.x-3.46)-0.79)*2.7,2.0));
					vec3 road=vec3(0.103,0.108,0.116)*(0.57+0.59*dust+0.33*wear-0.19*repair-0.18*tyres);
					// Cast-iron drain covers, set flush in the road.
					vec2 drain=vec2(vRoad.x-5.3,mod(vRoad.y+5.0,26.0)-13.0);
					float r=length(drain);
					float lattice=sin(105.0*(drain.x-drain.y))*sin(105.0*(drain.x+drain.y));
					float iron=0.045+0.018*lattice*(1.0-smoothstep(0.006,0.023,max(px.x,px.y)));
					iron+=0.039*smoothstep(0.33,0.35,r)-0.04*smoothstep(0.35,0.37,r);
					road=mix(road,vec3(iron)*(1.0-0.51*step(0.38,r)),1.0-smoothstep(0.4,0.41+px.x,r));
					// Faded white lines and pedestrian crossings, well clear of the crease.
					float side=(1.0-smoothstep(0.038,0.065+px.x,abs(p.x-6.3)))*min(1.0,0.11/px.x);
					float dash=(1.0-smoothstep(0.04,0.06+px.x,abs(p.x-3.44)))*step(2.1,mod(p.y+1.0,5.0))*smoothstep(12.0,16.0,p.y);
					float stripes=step(abs(p.y-48.0),1.6)*step(p.x,5.92)*step(0.43,fract(p.x));
					float paint=max(side,max(dash,stripes))*smoothstep(0.38,0.81,0.35*dust+0.43*grit+0.22*wear);
					road=mix(road,vec3(0.64,0.61,0.52),paint*0.8);
					vec3 earth=mix(vec3(0.12,0.076,0.046),vec3(0.374,0.257,0.145),dust*0.6+0.4*wear);
					float shoulder=smoothstep(6.67,7.08,p.x+0.74*(dust-0.47)+0.61*(grit-0.5));
					vec3 ground=mix(road,earth,shoulder);
					ground*=1.0-0.28*(1.0-smoothstep(0.0,0.54,abs(p.x-6.64+0.21*dust)));
					vec2 uv=vec2(0.5)+vRoad/vec2(${PITCH_W},-${PITCH_L.toFixed(1)});
					vec4 chalk=texture2D(uChalk,uv);
					if(all(lessThan(abs(uv-0.5),vec2(0.5)))) ground=mix(ground,chalk.rgb,chalk.a);
					diffuseColor.rgb=ground*grain*(0.55+0.9*grit);`,
			)
			.replace(
				"#include <roughnessmap_fragment>",
				`#include <roughnessmap_fragment>
					roughnessFactor-= (1.0-shoulder)*(0.07+uDew*0.17);`,
			);
	};
	return { mat, surface: { map: marks, ctx, width: sheet.width, height: sheet.height, dirty: false, stamps: 0 } };
}
