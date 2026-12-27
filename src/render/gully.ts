import * as THREE from "three";
import { Rng } from "../core/math.ts";
import { CREASE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { LANE } from "../sim/boundary.ts";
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
	// Missing chips, then larger ragged fissures with crumbling edges.
	for (let i = 0; i < 12500; i++) {
		g.fillStyle = rng.chance(0.6) ? "#180f0a64" : "#f3eed75e";
		const r = rng.range(0.6, 2.9);
		g.beginPath();
		g.ellipse(rng.next() * n, rng.next() * n, r, r * 0.62, rng.next() * Math.PI, 0, 2 * Math.PI);
		g.fill();
	}
	function crack(x: number, y: number, direction: number, steps: number, width: number) {
		const path = new Path2D();
		path.moveTo(x, y);
		for (let i = 0; i < steps; i++) {
			direction += rng.gauss() * 0.28;
			x += Math.cos(direction) * 6 + rng.gauss() * 2.9;
			y += Math.sin(direction) * 6 + rng.gauss() * 2.9;
			path.lineTo(x, y);
			if (width > 1.7 && rng.chance(0.1)) crack(x, y, direction + (rng.chance(0.5) ? 1 : -1), 12, 1.2);
			if (x < 4 || y < 4 || x > n - 4 || y > n - 4) break;
		}
		g.strokeStyle = "#3a251b56";
		g.lineWidth = width * 3.3;
		g.stroke(path);
		g.strokeStyle = "#211714b0";
		g.lineWidth = width;
		g.stroke(path);
	}
	for (let i = 0; i < 24; i++)
		crack(rng.next() * n, rng.next() * n, rng.next() * 2 * Math.PI, rng.range(18, 65), rng.range(1, 3.2));
	const map = canvasTexture(tile, false, true);
	const normalMap = canvasTexture(normalFromHeight(tile, 0.82), false, true);
	map.anisotropy = normalMap.anisotropy = anisotropy;
	return { map, normalMap };
}

/** Weathered asphalt between the kerbs. Scuffs and chalk share a transparent
 * canvas so the asphalt shows through all the way from one wicket to the other. */
export function street(anisotropy: number, dew: THREE.IUniform<number>) {
	const { map, normalMap } = asphalt(anisotropy);
	const [sheet, ctx] = canvas(1024, 4096);
	const rng = new Rng(931);
	ctx.scale(sheet.width / PITCH_W, sheet.height / PITCH_L);
	ctx.translate(PITCH_W / 2, PITCH_L / 2);
	// Draw over each line in short, uneven passes, leaving powder on either side.
	const chalk = (x: number, z: number, dx: number, dz: number, wide = false) => {
		ctx.save();
		ctx.translate(x, z);
		ctx.rotate(Math.atan2(dz, dx));
		const length = Math.hypot(dx, dz);
		ctx.lineCap = "round";
		ctx.fillStyle = ctx.strokeStyle = wide ? "#f8b339" : "#fff4d7";
		for (let pass = 0; pass < 4; pass++) {
			let start = rng.range(-0.055, 0.04);
			const offset = pass === 0 ? 0 : rng.gauss() * 0.023;
			while (start < length) {
				const end = Math.min(start + rng.range(0.24, 0.9), length + rng.range(0, 0.048));
				ctx.beginPath();
				let drift = 0;
				for (let u = start; u <= end; u += 0.014) {
					drift = 0.88 * drift + rng.gauss() * 0.004;
					ctx.lineTo(u, offset + drift + (pass ? 0.021 * Math.sin(u * 7 + pass) : 0));
				}
				ctx.globalAlpha = pass === 0 ? 0.92 : rng.range(0.22, 0.57);
				ctx.lineWidth = pass === 0 ? 0.049 : rng.range(0.013, 0.044);
				ctx.stroke();
				start = end + rng.range(0.005, 0.08);
			}
		}
		for (let k = 0; k < length * 180; k++) {
			ctx.globalAlpha = rng.range(0.15, 0.72);
			ctx.fillRect(rng.next() * length, rng.gauss() * 0.05, rng.range(0.004, 0.026), 0.008);
		}
		ctx.restore();
	};
	for (const e of [-1, 1]) {
		chalk(-1.82, e * CREASE_Z, 3.64, 0);
		chalk(-1.32, e * STUMPS_Z, 2.64, 0);
		for (const side of [-1, 1]) {
			chalk(side * 1.32, e * CREASE_Z, 0, e * 2.56);
			chalk(side * 0.89, e * 8.89, 0, e * 0.61, true);
		}
	}
	// Scuffed rubber and bat taps rub out parts of the crease and drag the chalk.
	for (const end of [-1, 1]) {
		for (let k = 0; k < 230; k++) {
			ctx.save();
			const across = rng.gauss() * 0.53;
			ctx.translate(across, end * (CREASE_Z + rng.gauss() * 0.47));
			ctx.rotate(rng.range(-0.8, 0.8));
			ctx.fillStyle = rng.chance(0.8) ? "#3b281d" : "#e3c590";
			ctx.globalCompositeOperation = "destination-out";
			ctx.globalAlpha = rng.range(0.11, 0.33);
			ctx.fillRect(-0.045, -0.075, 0.09, 0.15);
			ctx.globalCompositeOperation = "source-over";
			ctx.globalAlpha = rng.range(0.05, 0.19);
			for (let i = 0; i < 6; i++)
				ctx.fillRect(
					-0.045 + rng.next() * 0.08,
					-0.07 + rng.gauss() * 0.018,
					rng.range(0.005, 0.025),
					rng.range(0.06, 0.2),
				);
			ctx.restore();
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
					float pits=eFbm(vRoad*4.6+7.4);
					float eroded=0.53*dust+0.35*pits+0.12*grit;
					float gritPatch=smoothstep(0.47,0.6,eroded);
					// Resealed rectangles with ragged edges and dark tyre paths.
					vec2 cell=vRoad/vec2(3.25,5.65)+0.5;
					vec2 jitter=vec2(eHash(floor(cell)+6.0),eHash(floor(cell)-13.0));
					vec2 edge=abs(fract(cell)-0.5+(jitter-0.5)*0.29)/(0.34+0.51*jitter.yx);
					float repair=step(0.84,eHash(floor(cell)))*(1.0-smoothstep(0.41,0.44,max(edge.x,edge.y)+0.07*grit+0.09*(dust-0.48)));
					float tyres=exp(-pow(abs(abs(p.x-3.46)-0.79+0.38*(wear-0.5))*2.7,2.0));
					// Dust collecting in the pitted tarmac and the two patches worn bare by shoes.
					float feet=1.0-smoothstep(0.34,1.4,length((p-vec2(0.0,8.7))*vec2(1.2,0.78))+1.7*(eroded-0.47));
					vec3 tar=vec3(0.106,0.098,0.089);
					vec3 sand=vec3(0.31,0.217,0.131);
					vec3 road=mix(tar,sand,clamp(0.12+0.44*gritPatch+feet*0.49,0.0,1.0));
					road*=0.42+0.65*dust+0.42*pits+0.25*wear-0.29*repair-0.2*tyres;
					// Worn lip around old resurfacing jobs.
					road*=1.0-0.34*repair*(1.0-repair)*4.0;
					// Cast-iron drain covers, set flush in the road.
					vec2 drain=vec2(vRoad.x-5.3,mod(vRoad.y+5.0,26.0)-13.0);
					float r=length(drain);
					float lattice=sin(105.0*(drain.x-drain.y))*sin(105.0*(drain.x+drain.y));
					float iron=0.045+0.018*lattice*(1.0-smoothstep(0.006,0.023,max(px.x,px.y)));
					iron+=0.039*smoothstep(0.33,0.35,r)-0.04*smoothstep(0.35,0.37,r);
					road=mix(road,vec3(iron)*(1.0-0.51*step(0.38,r)),1.0-smoothstep(0.4,0.41+px.x,r));
					// Hand-drawn chalk boundary. The road darkens under the shops and
					// collects sand and dust along the broken edges of the pavement.
					vec2 line=p-vec2(${LANE.x.toFixed(1)},${LANE.z.toFixed(1)});
					float d=line.y;
					float aa=max(fwidth(d),0.005);
					float paint=step(line.x,0.0)*(1.0-smoothstep(0.012,0.046+aa,abs(d+0.026*(grit-0.5))))*min(1.0,0.07/aa);
					float shoulder=smoothstep(3.8,6.2,p.x+3.6*(eroded-0.47)+0.82*(grit-0.5));
					vec3 earth=mix(vec3(0.14,0.092,0.062),vec3(0.39,0.262,0.16),dust*0.6+0.4*wear);
					vec3 ground=mix(road,earth,shoulder*0.8);
					ground*=1.0-0.46*smoothstep(5.35,6.1,p.x);
					ground*=1.0-0.36*smoothstep(0.54,0.7,pits+0.2*(grit-0.5));
					ground=mix(ground,vec3(0.93,0.83,0.66),paint*smoothstep(0.21,0.74,0.55*grit+0.45*dust));
					vec2 uv=vec2(0.5)+vRoad/vec2(${PITCH_W},-${PITCH_L.toFixed(1)});
					vec4 chalk=texture2D(uChalk,uv);
					if(all(lessThan(abs(uv-0.5),vec2(0.5)))) ground=mix(ground,chalk.rgb,chalk.a*smoothstep(0.1,0.51,0.6*pits+0.4*grit));
					diffuseColor.rgb=ground*grain*(0.43+1.14*grit);`,
			)
			.replace(
				"#include <roughnessmap_fragment>",
				`#include <roughnessmap_fragment>
					roughnessFactor-= (1.0-shoulder)*(0.07+uDew*0.17);`,
			);
	};
	return { mat, surface: { map: marks, ctx, width: sheet.width, height: sheet.height, dirty: false, stamps: 0 } };
}

/** Wind pushes fallen leaves into little drifts against the brickwork. */
function leafDrifts() {
	const rng = new Rng(831);
	const blade = new THREE.BufferGeometry();
	blade.setAttribute(
		"position",
		new THREE.Float32BufferAttribute([0, 0.1, -0.52, -0.21, 0.07, -0.08, 0, 0, 0, 0.21, 0.09, -0.08, 0, 0.16, 0.5], 3),
	);
	blade.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 3]);
	blade.computeVertexNormals();
	const leaves = new THREE.InstancedMesh(
		blade,
		new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1 }),
		720,
	);
	const matrix = new THREE.Matrix4(),
		colour = new THREE.Color(),
		scale = new THREE.Vector3();
	const tones = ["#86562e", "#a26330", "#9a7637", "#715335", "#b58b47", "#777437"];
	for (let i = 0; i < leaves.count; i++) {
		const side = i % 2 ? 1 : -1;
		const z = Math.floor(i / 60) * 3.2 - 17.6 + side * 0.87 + rng.gauss() * 0.74;
		const size = rng.range(0.055, 0.16);
		matrix.makeRotationY(rng.next() * Math.PI * 2).scale(scale.set(size, size, size));
		matrix.setPosition(side * (LANE.x - 0.05 - Math.abs(rng.gauss()) * 0.36), rng.range(0.002, 0.008), z);
		leaves.setMatrixAt(i, matrix);
		leaves.setColorAt(i, colour.set(rng.pick(tones)));
	}
	leaves.receiveShadow = true;
	return leaves;
}

/** Low brick walls topped with fine wire. Only draw the mesh from the lane
 * so a camera just behind it can still follow play through the fence. */
export function sideWalls() {
	const group = new THREE.Group();
	group.add(leafDrifts());
	const length = 2 * LANE.z;
	const rng = new Rng(613);
	const [brick, g] = canvas(1024, 128);
	g.fillStyle = "#a88a73";
	g.fillRect(0, 0, brick.width, brick.height);
	for (let row = 0; row < 7; row++) {
		for (let i = -1; i < 20; i++) {
			const x = (i + (row % 2) * 0.5) * 51.2;
			g.fillStyle = `hsl(${rng.range(11, 25)} ${rng.range(26, 46)}% ${rng.range(35, 50)}%)`;
			g.fillRect(x + 1, row * 18.3 + 1, 49, 16.5);
		}
	}
	const wash = g.createLinearGradient(0, 0, 0, 128);
	wash.addColorStop(0, "#26140777");
	wash.addColorStop(0.24, "#fff1d51a");
	wash.addColorStop(0.68, "#f5e6bd0a");
	wash.addColorStop(1, "#241e18a0");
	g.fillStyle = wash;
	g.fillRect(0, 0, brick.width, brick.height);
	for (let i = 0; i < 18000; i++) {
		g.fillStyle = rng.chance(0.5) ? "#f4d6ae33" : "#220e082b";
		g.fillRect(rng.range(0, 1024), rng.range(0, 128), rng.range(1, 5), rng.range(1, 3));
	}
	const map = canvasTexture(brick, true, true);
	map.repeat.x = length / 5;
	const wall = new THREE.Mesh(new THREE.BoxGeometry(length, 0.64, 0.18), new THREE.MeshStandardMaterial({ map }));
	const cap = new THREE.Mesh(
		new THREE.BoxGeometry(length, 0.075, 0.21),
		new THREE.MeshStandardMaterial({ color: 0xcdbda5 }),
	);
	wall.castShadow = wall.receiveShadow = cap.castShadow = cap.receiveShadow = true;

	const [wire, ctx] = canvas(512, 512);
	ctx.strokeStyle = "#233432";
	ctx.lineWidth = 1.4;
	for (let i = -512; i < 1024; i += 32) {
		ctx.moveTo(i, 0);
		ctx.lineTo(i + 512, 512);
		ctx.moveTo(i, 0);
		ctx.lineTo(i - 512, 512);
	}
	ctx.stroke();
	const mesh = canvasTexture(wire, true, true);
	mesh.repeat.set(length / 2, 2);
	const fence = new THREE.Mesh(
		new THREE.PlaneGeometry(length, 4),
		new THREE.MeshBasicMaterial({ map: mesh, transparent: true, opacity: 0.64, depthWrite: false }),
	);
	const pole = new THREE.Mesh(
		new THREE.CylinderGeometry(0.028, 0.028, 4.1, 8),
		new THREE.MeshStandardMaterial({ color: 0x395d59 }),
	);
	for (const side of [-1, 1]) {
		const row = new THREE.Group();
		row.rotation.y = (-side * Math.PI) / 2;
		row.position.x = side * (LANE.x + 0.09);
		row.add(
			wall.clone().translateY(0.32),
			cap.clone().translateY(0.6775),
			fence.clone().translateY(2.715).translateZ(0.06),
		);
		for (let x = -LANE.z; x <= LANE.z; x += 5) row.add(pole.clone().translateX(x).translateY(2.765).translateZ(0.03));
		group.add(row);
	}
	return group;
}
