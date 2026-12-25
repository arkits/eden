// Uploads release/{windows,macos,linux} to Steam with SteamPipe.
// node scripts/upload.mjs [branch] [--preview]
// Set STEAM_APP_ID (or steam/app.json) and STEAM_USER. SteamCMD must be on the PATH, or set STEAMCMD.
// Without a branch the build is uploaded but not set live anywhere.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const args = process.argv.slice(2);
const preview = args.includes("--preview");
const branch = args.find((a) => !a.startsWith("--")) ?? "";
if (branch === "default") throw new Error("Steam only lets a person set the default branch live, on the partner site.");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const appId = Number(process.env.STEAM_APP_ID) || read("steam/app.json").appId;
if (!appId) throw new Error("Set the app ID in steam/app.json or STEAM_APP_ID. See docs/STEAM.md");
const { version } = read("package.json");

// Steam gives a new app these depot numbers when they are added in order.
const depots = { windows: appId + 1, macos: appId + 2, linux: appId + 3 };
const ready = Object.keys(depots).filter((os) => existsSync(join(root, "release", os)));
if (!ready.length) throw new Error("Nothing to upload. Run npm run pack first.");

/** Valve's nested "key" "value" text. */
const vdf = (o, pad = "") =>
	Object.entries(o)
		.map(([k, v]) =>
			typeof v === "object" ? `${pad}"${k}"\n${pad}{\n${vdf(v, `${pad}\t`)}\n${pad}}` : `${pad}"${k}" "${v}"`,
		)
		.join("\n");
const out = join(root, "release/steam");
mkdirSync(out, { recursive: true });
const file = join(out, "app_build.vdf");
writeFileSync(
	file,
	`${vdf({
		AppBuild: {
			AppID: appId,
			Desc: `Eden ${version}${process.env.GITHUB_SHA ? ` ${process.env.GITHUB_SHA.slice(0, 7)}` : ""}`,
			Preview: preview ? 1 : 0,
			SetLive: branch,
			ContentRoot: join(root, "release"),
			BuildOutput: out,
			Depots: Object.fromEntries(
				ready.map((os) => [
					depots[os],
					{ FileMapping: { LocalPath: `./${os}/*`, DepotPath: ".", Recursive: 1 }, FileExclusion: "*.pdb" },
				]),
			),
		},
	})}\n`,
);
console.log(`${file}\nDepots: ${ready.map((os) => `${os} ${depots[os]}`).join(", ")}`);
if (args.includes("--dry-run")) process.exit(0);
const user = process.env.STEAM_USER;
if (!user) throw new Error("Set STEAM_USER to the build account's name.");
const r = spawnSync(process.env.STEAMCMD ?? "steamcmd", ["+login", user, "+run_app_build", file, "+quit"], {
	stdio: "inherit",
});
process.exit(r.status ?? 1);
