import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { TEAMS, type TeamId } from "../data/teams.ts";

const models = import.meta.glob<string>("../../assets/crests/*.glb", { eager: true, query: "?url", import: "default" });

/** The crests fill a square in the UI. For a circular frame, allow for projecting wings and corners. */
function fitRing(group: THREE.Group) {
	let radiusSq = 0;
	const point = new THREE.Vector3();
	group.updateMatrixWorld();
	group.traverse((part) => {
		if (!(part instanceof THREE.Mesh)) return;
		const positions = part.geometry.getAttribute("position");
		for (let i = 0; i < positions.count; i++) {
			point.fromBufferAttribute(positions, i).applyMatrix4(part.matrixWorld);
			radiusSq = Math.max(radiusSq, point.lengthSq());
		}
	});
	group.scale.setScalar(Math.min(1, 1.01 / Math.sqrt(radiusSq)));
}

function free(group: THREE.Object3D) {
	group.traverse((part) => {
		if (!(part instanceof THREE.Mesh)) return;
		part.geometry.dispose();
		for (const material of [part.material].flat()) material.dispose();
	});
}

/** A transparent insert over the existing wipe. Only the two clubs playing need models.
 * Keep the stadium renderer, its exposure and its postprocessing out of the broadcast graphics. */
export class Stinger {
	private readonly scene = new THREE.Scene();
	private readonly camera = new THREE.PerspectiveCamera(31, 1, 0.1, 20);
	private readonly models = new Map<TeamId, THREE.Group>();
	private readonly rings = new THREE.Group();
	private readonly trim = new THREE.MeshStandardMaterial({ metalness: 0.6, roughness: 0.28 });
	private readonly glint = new THREE.DirectionalLight(0xfffcf0, 0.26);
	private renderer?: THREE.WebGLRenderer;
	private environment?: THREE.WebGLRenderTarget;
	private frame = 0;
	private disposed = false;

	constructor(teams: readonly TeamId[]) {
		const loader = new GLTFLoader();
		for (const team of teams) {
			const url = models[`../../assets/crests/${team}.glb`];
			if (!url) continue;
			loader.load(
				url,
				({ scene }) => {
					if (this.disposed) return free(scene);
					fitRing(scene);
					this.models.set(team, scene);
					scene.visible = false;
					this.scene.add(scene);
					try {
						if (!this.renderer) this.setup();
						this.renderer?.compile(this.scene, this.camera);
					} catch (error) {
						console.warn("Using flat crests for replays", error);
						this.dispose();
					}
				},
				undefined,
				(error) => console.warn("Using flat crest for", team, error),
			);
		}
	}

	private setup() {
		const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
		this.renderer = renderer;
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		renderer.toneMappingExposure = 0.86;
		renderer.domElement.setAttribute("aria-hidden", "true");
		this.camera.position.z = 5.5;
		const studio = new RoomEnvironment();
		const pmrem = new THREE.PMREMGenerator(renderer);
		this.environment = pmrem.fromScene(studio, 0.015);
		studio.dispose();
		pmrem.dispose();
		this.scene.environment = this.environment.texture;
		this.scene.environmentIntensity = 0.82;
		const light = (color: number, power: number, x: number, y: number, z: number) => {
			const lamp = new THREE.DirectionalLight(color, power);
			lamp.position.set(x, y, z);
			this.scene.add(lamp);
		};
		light(0xfff1d3, 1.4, -3, 4, 3);
		light(0xcfffff, 4, 1, 3, -2);
		light(0xc5d4ff, 1.8, -5, -2, 0.8);
		this.scene.add(this.glint, this.rings);
		const gold = new THREE.MeshStandardMaterial({ color: 0xffce64, metalness: 0.84, roughness: 0.21 });
		const navy = new THREE.MeshStandardMaterial({ color: 0x081943, metalness: 0.65, roughness: 0.28 });
		const arc = (r: number, width: number, start: number, length: number, z: number, metal: THREE.Material) => {
			const m = new THREE.Mesh(new THREE.TorusGeometry(r, width, 10, 128, length), metal);
			m.position.z = z;
			m.rotation.z = start;
			this.rings.add(m);
		};
		arc(1.56, 0.086, 0, Math.PI * 2, -1.3, navy);
		arc(1.43, 0.016, 0, Math.PI * 2, -1.23, gold);
		for (const a of [0, Math.PI]) {
			arc(1.56, 0.026, a, 2.25, -1.21, this.trim);
			arc(1.57, 0.009, a, 0.92, -1.18, gold);
			arc(1.72, 0.032, a + 0.2, 2.4, -1.52, this.trim);
		}
	}

	play(team: TeamId) {
		const model = this.models.get(team);
		const renderer = this.renderer;
		if (!model || !renderer || renderer.getContext().isContextLost()) return;
		const canvas = renderer.domElement;
		cancelAnimationFrame(this.frame);
		this.trim.color.set(TEAMS[team].cloth);
		for (const group of this.models.values()) group.visible = group === model;
		const size = Math.ceil(Math.min(innerWidth, innerHeight) * devicePixelRatio * 0.84);
		if (canvas.width !== size) renderer.setSize(size, size, false);
		const start = performance.now();
		const draw = (now: number) => {
			if (!canvas.isConnected) return;
			const t = THREE.MathUtils.clamp((now - start) / 920, 0, 1);
			const enter = Math.max(0, 1 - t / 0.42) ** 3;
			const leave = Math.max(0, (t - 0.59) / 0.41) ** 3;
			model.rotation.set(0.13 - 0.22 * t, -0.65 + 1.22 * t - enter + 0.6 * leave, 0.12 - 0.2 * t);
			model.position.z = 0.25 + enter + leave * 2.1;
			this.rings.rotation.set(0.19 - 0.32 * t, 0.32 - 0.66 * t, 1.55 * t - 0.8);
			this.glint.position.set(-5 + 10 * t, 1.2 - 2.4 * t, 3);
			renderer.render(this.scene, this.camera);
			if (t < 1) this.frame = requestAnimationFrame(draw);
		};
		this.frame = requestAnimationFrame(draw);
		return canvas;
	}

	dispose() {
		this.disposed = true;
		cancelAnimationFrame(this.frame);
		free(this.scene);
		this.models.clear();
		this.environment?.dispose();
		this.renderer?.dispose();
		this.renderer?.forceContextLoss();
	}
}
