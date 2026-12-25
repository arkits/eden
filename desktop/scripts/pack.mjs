// Packages the game into the plain folders that Steam uploads: release/<windows|macos|linux>.
// node scripts/pack.mjs [windows|macos|linux]   Defaults to this machine's system.
// Run `npm run build:web` and `npm run build:shell` first, or use `npm run pack`.
import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Arch, build, Platform } from "electron-builder";

const root = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const os = process.argv[2] ?? { win32: "windows", darwin: "macos", linux: "linux" }[process.platform];
const target = {
	windows: { platform: Platform.WINDOWS, arch: [Arch.x64], sdk: "win64", koffi: ["win32-x64"] },
	macos: { platform: Platform.MAC, arch: [Arch.universal], sdk: "osx", koffi: ["darwin-x64", "darwin-arm64"] },
	linux: { platform: Platform.LINUX, arch: [Arch.x64], sdk: "linux64", koffi: ["linux-x64"] },
}[os];
if (!target) throw new Error(`Unknown system "${os}"`);

const { version } = JSON.parse(readFileSync(join(root, "node_modules/koffi/package.json"), "utf8"));
// npm installs the Steam bridge for this machine only. Fetch the others when packaging for them.
for (const k of target.koffi) {
	const dir = join(root, "node_modules/@koromix", `koffi-${k}`);
	if (existsSync(dir)) continue;
	const cwd = join(root, "node_modules/@koromix");
	const shell = process.platform === "win32";
	const out = execFileSync("npm", ["pack", "--silent", `@koromix/koffi-${k}@${version}`], {
		cwd,
		encoding: "utf8",
		shell,
	});
	const tar = out.trim().split("\n").at(-1);
	execFileSync("tar", ["-xzf", tar], { cwd });
	renameSync(join(cwd, "package"), dir);
	rmSync(join(cwd, tar));
}

const sdk = join(root, "steam/sdk/redistributable_bin", target.sdk);
const hasSdk = existsSync(sdk);
for (const [file, how] of [
	["../dist/index.html", "build:web"],
	["out/main.js", "build:shell"],
	["out/preload.cjs", "build:shell"],
])
	if (!existsSync(join(root, file))) throw new Error(`${file} is missing. Run: npm run ${how}`);

// The app ID comes from steam/app.json, or from STEAM_APP_ID when CI builds.
const appId = Number(process.env.STEAM_APP_ID) || JSON.parse(readFileSync(join(root, "steam/app.json"), "utf8")).appId;
mkdirSync(join(root, "release"), { recursive: true });
writeFileSync(join(root, "release/app.json"), JSON.stringify({ appId }));

// CI passes missing secrets as empty text, which electron-builder would take for a certificate path.
for (const k of ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"])
	if (!process.env[k]) delete process.env[k];

const stage = join(root, "release/.stage");
const final = join(root, "release", os);
rmSync(stage, { recursive: true, force: true });
rmSync(final, { recursive: true, force: true });

await build({
	projectDir: root,
	publish: "never",
	targets: target.platform.createTarget("dir", ...target.arch),
	config: {
		appId: "net.kindaworks.eden",
		productName: "Eden",
		copyright: `Copyright © ${new Date().getFullYear()} Kindaworks`,
		directories: { output: stage, buildResources: "build" },
		npmRebuild: false,
		asar: true,
		files: [
			"out/**",
			"package.json",
			"!**/*.{md,map,d.ts,h,hh,cc,c}",
			"!**/{docs,doc,scripts,test,tests,example,examples}/**",
			// The Steam library lists build tools as dependencies. Only these three run.
			"!node_modules/!(steamworks-ffi-node|koffi|@koromix)/**",
			"!node_modules/steamworks-ffi-node/node_modules/**",
			"!node_modules/koffi/{vendor,lib}/**",
			"!node_modules/koffi/src/**/*.{S,asm,inc,txt}",
			// Only the chosen system's native code goes in.
			`!node_modules/@koromix/!(${target.koffi.map((k) => `koffi-${k}`).join("|")})/**`,
			"!node_modules/@koromix/*/musl_*/**",
			`!node_modules/steamworks-ffi-node/prebuilds/!(${target.koffi.join("|")})/**`,
		],
		asarUnpack: ["**/*.node"],
		extraResources: [
			{ from: "../dist", to: "web", filter: ["**/*", "!**/*.map", "!og.jpg"] },
			{ from: "release/app.json", to: "steam/app.json" },
			{ from: "build/icon.png", to: "icon.png" },
			...(hasSdk ? [{ from: sdk, to: `steam/sdk/redistributable_bin/${target.sdk}` }] : []),
		],
		electronLanguages: ["en-US", "en"],
		electronFuses: {
			runAsNode: false,
			enableNodeOptionsEnvironmentVariable: false,
			enableNodeCliInspectArguments: false,
			enableEmbeddedAsarIntegrityValidation: true,
			onlyLoadAppFromAsar: true,
			grantFileProtocolExtraPrivileges: false,
			resetAdHocDarwinSignature: os === "macos",
		},
		win: { icon: "build/icon.ico", executableName: "Eden", legalTrademarks: "Eden" },
		linux: { icon: "build/icon.png", executableName: "eden", category: "Game", syncDesktopName: true },
		mac: {
			icon: "build/icon.icns",
			category: "public.app-category.sports-games",
			minimumSystemVersion: "13.0",
			darkModeSupport: true,
			hardenedRuntime: true,
			gatekeeperAssess: false,
			entitlements: "build/entitlements.mac.plist",
			entitlementsInherit: "build/entitlements.mac.plist",
			// Signed and notarised when the usual CSC_* and APPLE_* variables are set.
			identity: process.env.CSC_LINK ? undefined : "-",
			notarize: Boolean(process.env.APPLE_TEAM_ID),
			x64ArchFiles: "Contents/Resources/app.asar.unpacked/node_modules/{@koromix,steamworks-ffi-node}/**",
			extendInfo: { GCSupportsControllerUserInteraction: true, NSHighResolutionCapable: true },
		},
	},
});

const made = readdirSync(stage).find((d) => statSync(join(stage, d)).isDirectory());
cpSync(join(stage, made), final, { recursive: true, verbatimSymlinks: true });
rmSync(stage, { recursive: true, force: true });
rmSync(join(root, "release/app.json"));
const steam = hasSdk
	? appId
		? `with Steam app ${appId}`
		: "with Steam files but no app ID"
	: "without Steam, because steam/sdk is empty";
console.log(`\nrelease/${os} is ready, ${steam}. See docs/STEAM.md`);
