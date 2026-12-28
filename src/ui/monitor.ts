import type * as THREE from "three";
import type { World } from "../render/world.ts";
import { h } from "./dom.ts";

export type MonitorMode = "off" | "fps" | "full";

/** The last few seconds of frame times, in milliseconds. */
export class FrameLog {
	readonly times: number[] = [];
	private skip = false;
	private readonly limit: number;
	constructor(limit = 600) {
		this.limit = limit;
	}
	push(ms: number) {
		if (this.skip) {
			this.skip = false;
			return;
		}
		this.times.push(ms);
		if (this.times.length > this.limit) this.times.shift();
	}
	/** Start again, leaving out the frame that is under way, such as one that lasted while the tab was hidden. */
	restart() {
		this.times.length = 0;
		this.skip = true;
	}
	/** Average frame time over the last `span` milliseconds. */
	recent(span = 500) {
		let sum = 0;
		let n = 0;
		while (n < this.times.length && sum < span) sum += this.times[this.times.length - ++n] as number;
		return n ? sum / n : undefined;
	}
	/** Average of the slowest one in a hundred frames. */
	worst() {
		const n = Math.ceil(this.times.length / 100);
		if (!n) return;
		const slow = this.times.toSorted((a, b) => b - a).slice(0, n);
		return slow.reduce((a, b) => a + b, 0) / n;
	}
}

/** The average of whatever was added since it was last read. */
class Mean {
	private sum = 0;
	private n = 0;
	add(x: number) {
		this.sum += x;
		this.n++;
	}
	take() {
		const mean = this.n ? this.sum / this.n : undefined;
		this.sum = this.n = 0;
		return mean;
	}
}

/** Time the graphics card spends on each frame. Only Chromium browsers and the desktop game can tell. */
class GpuTimer {
	readonly mean = new Mean();
	private readonly gl: WebGL2RenderingContext;
	private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
	/** Answers arrive a few frames late. */
	private readonly waiting: WebGLQuery[] = [];
	private readonly spare: WebGLQuery[] = [];
	private open?: WebGLQuery;
	constructor(gl: WebGL2RenderingContext) {
		this.gl = gl;
		this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
	}
	begin() {
		const { gl, ext } = this;
		if (!ext || this.open || this.waiting.length > 7) return;
		const q = this.spare.pop() ?? gl.createQuery();
		if (!q) return;
		gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
		this.open = q;
	}
	end() {
		const { gl, ext, waiting } = this;
		if (!ext) return;
		if (this.open) {
			gl.endQuery(ext.TIME_ELAPSED_EXT);
			waiting.push(this.open);
			this.open = undefined;
		}
		// Reading this clears it, and it means that every answer still to come is wrong.
		const broken = gl.getParameter(ext.GPU_DISJOINT_EXT);
		while (waiting[0] && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
			const q = waiting.shift() as WebGLQuery;
			if (!broken) this.mean.add(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
			this.spare.push(q);
		}
	}
	dispose() {
		this.end();
		for (const q of [...this.waiting, ...this.spare]) this.gl.deleteQuery(q);
	}
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumSignificantDigits: 3 });
const ms = (x?: number) => (x === undefined ? "n/a" : `${x.toFixed(1)} ms`);
const rate = (x?: number) => (x ? String(Math.round(1000 / x)) : "–");

const BARS = 120;
const HEIGHT = 48;
/** How often the numbers change, in milliseconds. Any faster and they cannot be read. */
const REFRESH = 250;

/** What is on screen while the monitor is on. */
class Readout {
	readonly log = new FrameLog();
	readonly el: HTMLElement;
	private readonly renderer: THREE.WebGLRenderer;
	private readonly full: boolean;
	private readonly gpu?: GpuTimer;
	private readonly cpu = new Mean();
	private readonly fps = h("b", null, "–");
	private readonly time = h("span");
	private readonly graph = h("canvas", { width: BARS * 2, height: HEIGHT });
	private readonly rows = h("dl");
	/** Moves the interface down by the height of the bar, which depends on how its rows wrap. */
	private readonly sizes = new ResizeObserver(() =>
		document.documentElement.style.setProperty("--bar", `${this.el.offsetHeight}px`),
	);
	private started = 0;
	private drawn = 0;

	constructor(renderer: THREE.WebGLRenderer, full: boolean) {
		this.renderer = renderer;
		this.full = full;
		if (full) this.gpu = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
		this.el = h(
			"div",
			{ class: full ? "monitor full" : "monitor", "aria-hidden": "true" },
			h("p", null, this.fps, " FPS", full && this.time),
			full && this.graph,
			full && this.rows,
		);
		if (full) this.sizes.observe(this.el);
	}

	begin(interval: number) {
		this.log.push(interval);
		this.started = performance.now();
		this.gpu?.begin();
	}

	end(world: World | undefined, target: number) {
		this.gpu?.end();
		const now = performance.now();
		this.cpu.add(now - this.started);
		if (now - this.drawn < REFRESH) return;
		this.drawn = now;
		const mean = this.log.recent();
		this.fps.textContent = rate(mean);
		if (!this.full) return;
		this.time.textContent = ms(mean);
		this.plot(1000 / target);
		const { info, domElement: canvas } = this.renderer;
		// Only Chromium has this.
		const { memory } = performance as { memory?: { usedJSHeapSize: number } };
		const rows: [string, string | undefined][] = [
			["1% low", `${rate(this.log.worst())} FPS`],
			["CPU", ms(this.cpu.take())],
			["GPU", ms(this.gpu?.mean.take())],
			["Draw calls", compact.format(info.render.calls)],
			["Triangles", compact.format(info.render.triangles)],
			["Geometries", compact.format(info.memory.geometries)],
			["Textures", compact.format(info.memory.textures)],
			["Shaders", String(info.programs?.length ?? 0)],
			["Memory", memory && `${Math.round(memory.usedJSHeapSize / 2 ** 20)} MB`],
			["Quality", world?.quality.name],
			["Resolution", `${canvas.width}×${canvas.height}`],
			["Scale", world && `${Math.round((100 * world.resolutionScale) / devicePixelRatio)}%`],
		];
		this.rows.replaceChildren(...rows.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v ?? "n/a"))));
	}

	/** Frame times, newest on the right. The line is the longest a frame may take to hold the target rate. */
	private plot(budget: number) {
		const g = this.graph.getContext("2d");
		if (!g) return;
		g.clearRect(0, 0, BARS * 2, HEIGHT);
		const times = this.log.times.slice(-BARS);
		times.forEach((t, i) => {
			g.fillStyle = t > budget * 2.5 ? "#ff4d3d" : t > budget * 1.43 ? "#ffb42e" : "#a9b8ac";
			const tall = Math.min(HEIGHT, (t / budget / 3) * HEIGHT);
			g.fillRect((BARS - times.length + i) * 2, HEIGHT - tall, 2, tall);
		});
		g.fillStyle = "#f4f1e6aa";
		g.fillRect(0, Math.round((HEIGHT * 2) / 3), BARS * 2, 1);
	}

	dispose() {
		this.gpu?.dispose();
		this.sizes.disconnect();
		document.documentElement.style.removeProperty("--bar");
		this.el.remove();
	}
}

/** The frame rate counter and rendering statistics that Settings can turn on. It costs nothing while off. */
export class Monitor {
	private readonly renderer: THREE.WebGLRenderer;
	private mode: MonitorMode = "off";
	private readout?: Readout;
	constructor(renderer: THREE.WebGLRenderer) {
		this.renderer = renderer;
	}
	show(mode: MonitorMode) {
		if (mode === this.mode) return;
		this.mode = mode;
		this.readout?.dispose();
		this.readout = mode === "off" ? undefined : new Readout(this.renderer, mode === "full");
		// Beside the interface rather than in it, since that is cleared after every match.
		if (this.readout) document.querySelector("#ui")?.after(this.readout.el);
	}
	/** Call as a frame starts, with the milliseconds since the last one did. */
	begin(interval: number) {
		this.readout?.begin(interval);
	}
	/** Call once the frame is drawn. */
	end(world: World | undefined, target: number) {
		this.readout?.end(world, target);
	}
	restart() {
		this.readout?.log.restart();
	}
}
