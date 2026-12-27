/**
 * Chromium's arguments for drawing on the graphics card, whichever system this is. A Mac has no Vulkan, so asking for it
 * there means drawing in software, many times slower.
 */
const ANGLE = { darwin: ["--use-angle=metal"], win32: ["--use-angle=d3d11"] };
export const GPU = [
	...(ANGLE[process.platform] ?? ["--use-angle=vulkan", "--enable-features=Vulkan"]),
	"--enable-gpu",
	"--ignore-gpu-blocklist",
];
