import * as THREE from "three";
import type { VenueId } from "../data/venues.ts";
import { NOISE } from "./glsl.ts";

const WEATHER = {
	// Cloud threshold, wind orientation, daylight haze, glow from the city.
	marine: { cloud: 0.49, wind: 0.8, day: "#c8dfec", night: "#243454", amount: 0.0011 },
	shalimar: { cloud: 0.55, wind: 1.6, day: "#f5d6ac", night: "#48334a", amount: 0.00078 },
	lords: { cloud: 0.43, wind: 3.7, day: "#dae4ef", night: "#303859", amount: 0.00085 },
	mcg: { cloud: 0.51, wind: 4.2, day: "#d1ecff", night: "#252d53", amount: 0.0012 },
	gully: { cloud: 0.54, wind: 1.7, day: "#ffe4c0", night: "#472e48", amount: 0.00115 },
	newlands: { cloud: 0.54, wind: 2.6, day: "#bcd9ea", night: "#1a3149", amount: 0.00095 },
	colosseum: { cloud: 0.57, wind: 3.3, day: "#edd9c2", night: "#342845", amount: 0.00072 },
};

export function hazeAt(venue: VenueId, night: boolean) {
	const w = WEATHER[venue];
	// Clear dry air by day: more than this lifts the blacks in the stands to milk.
	return { color: night ? w.night : w.day, amount: w.amount * (night ? 1 : 0.32) };
}

/** Project cloud layers onto the sky sphere, using the same sky for diffuse light and reflections by day. */
export function sky(venue: VenueId, night: boolean, sun: THREE.Vector3) {
	const w = WEATHER[venue];
	const key = night ? new THREE.Vector3(Math.cos(w.wind), 0.47, Math.sin(w.wind)).normalize() : sun;
	const material = new THREE.ShaderMaterial({
		side: THREE.BackSide,
		depthWrite: false,
		defines: night ? { NIGHT: 1 } : {},
		uniforms: {
			uKey: { value: key },
			uHorizon: { value: new THREE.Color(hazeAt(venue, night).color) },
			uCloud: { value: w.cloud },
			uWind: { value: new THREE.Vector2(Math.cos(w.wind), Math.sin(w.wind)) },
			uTime: { value: 0 },
			uProgress: { value: 0 },
		},
		vertexShader: /* glsl */ `
			varying vec3 vD;
			void main() {
				vD = position;
				vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
				gl_Position = p.xyww;
			}`,
		fragmentShader: /* glsl */ `
			varying vec3 vD;
			uniform vec3 uKey, uHorizon;
			uniform float uCloud, uTime, uProgress;
			uniform vec2 uWind;
			${NOISE}
			void main() {
				vec3 d = normalize(vD);
				float h = max(0.0, d.y);
				float s = clamp(dot(d, uKey), 0.0, 1.0);
				float radius = length(d - uKey);
				vec2 q = d.xz / (h + 0.085);
				mat2 wind = mat2(uWind.x, uWind.y, -uWind.y, uWind.x);
				vec2 p = q * 1.25 + uWind * (17.0 + uTime * 0.008);
				float bank = eFbm(p);
				float detail = eFbm(p * 4.1 + bank * 2.1 + uWind * (uTime * 0.012));
				float density = 0.72 * bank + 0.36 * detail;
				float cloud = smoothstep(uCloud - 0.04, uCloud + 0.145, density) * smoothstep(0.01, 0.13, h);
				float cirrus = smoothstep(0.46, 0.80, eFbm(wind * q * vec2(0.8, 5.0) + bank + uWind * (uTime * 0.004))) * smoothstep(0.08, 0.44, h);
				float slope = bank - eFbm(p + uKey.xz * 0.16);
				float rim = clamp(0.44 + 3.5 * slope + 2.4 * (uCloud - density) + 0.38 * s, 0.0, 1.0);
				#ifdef NIGHT
					vec3 c = mix(uHorizon * 2.4, vec3(0.005,0.010,0.034), 1.0 - exp(-h * 5.2));
					vec2 stars = d.xz / (h + 0.42) * 175.0;
					float brightness = smoothstep(0.992, 1.0, eHash(floor(stars)));
					c += vec3(0.46,0.56,0.73) * brightness * (1.0 - smoothstep(0.03,0.42,length(fract(stars)-0.5))) * smoothstep(0.16,0.55,h);
					c += vec3(0.14,0.19,0.29) * (exp(-radius * 12.0) + 2.0 * exp(-radius * 68.0));
					float moon = 1.0 - smoothstep(0.011,0.011 + max(fwidth(radius),0.0005),radius);
					c += vec3(1.3,1.47,1.6) * moon * (0.7 + eNoise(d.xy * 330.0));
					vec3 clouds = vec3(0.014,0.024,0.052) + vec3(0.038,0.051,0.085) * rim
						+ vec3(0.19,0.079,0.04) * exp(-h * 7.0) + vec3(0.15,0.2,0.3) * pow(s,34.0) * rim;
					c = mix(c, clouds, cloud * 0.80 + cirrus * 0.13);
				#else
					vec3 horizon = mix(uHorizon, uHorizon * vec3(1.12, 0.94, 0.78), uProgress * 0.55);
					vec3 zenith = mix(vec3(0.064,0.244,0.68), vec3(0.045,0.18,0.54), uProgress * 0.4);
					vec3 c = mix(horizon, zenith, 1.0 - exp(-h * 4.4));
					c += mix(vec3(0.76,0.55,0.29), vec3(1.02,0.58,0.24), uProgress * 0.6) * pow(s, 5.0) * exp(-h * 1.8);
					c = mix(c, vec3(1.0,1.08,1.23), cirrus * 0.21);
					vec3 clouds = mix(vec3(0.41,0.50,0.67), mix(vec3(1.62,1.55,1.39), vec3(1.78,1.34,0.98), uProgress * 0.55), rim);
					clouds += vec3(1.4,1.08,0.68) * pow(s,12.0) * (1.0-cloud);
					c = mix(c, clouds, cloud * 0.96);
					c += vec3(1.0,0.85,0.63) * (pow(s,54.0)*0.68 + pow(s,920.0)*9.0) * (1.0-0.9*cloud);
					// The day camera is stopped down for the sunlit pitch. The sky, and the shade it lights, keep their brightness.
					c *= 1.35;
				#endif
				gl_FragColor = vec4(c, 1.0);
			}`,
	});
	const dome = new THREE.Mesh(new THREE.SphereGeometry(600, 48, 24), material);
	dome.frustumCulled = false;
	dome.renderOrder = -10;
	return dome;
}
