import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "./bridge.d.ts";

const hello = ipcRenderer.sendSync("hello");
let full: boolean = hello.fullscreen;
ipcRenderer.on("fullscreen", (_, on: boolean) => {
	full = on;
});

const bridge: DesktopBridge = {
	version: hello.version,
	platform: hello.platform,
	steam: hello.steam,
	deck: hello.deck,
	saves: hello.saves,
	write: (name, text) => ipcRenderer.send("write", name, text),
	unlock: (id) => ipcRenderer.send("unlock", id),
	stats: (values) => ipcRenderer.send("stats", values),
	presence: (token, values) => ipcRenderer.send("presence", token, values),
	fullscreen: () => full,
	setFullscreen: (on) => ipcRenderer.send("fullscreen", on),
	onFullscreen: (fn) => void ipcRenderer.on("fullscreen", (_, on: boolean) => fn(on)),
	onOverlay: (fn) => void ipcRenderer.on("overlay", (_, on: boolean) => fn(on)),
	openLink: (url) => ipcRenderer.send("link", url),
	quit: () => ipcRenderer.send("quit"),
};
contextBridge.exposeInMainWorld("desktop", bridge);
