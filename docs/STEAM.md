# Putting Eden on Steam

The game, its Steam features, the store art and the upload script are in this repo. You need to add a partner account, an app ID and Valve's library files.

## 1. What only you can do

1. Join [Steamworks](https://partner.steamgames.com/), and pay the app fee. Valve checks your identity and tax details, which can take some days.
2. Create the app. Its number goes in `desktop/steam/app.json`, or in the `STEAM_APP_ID` variable.
3. Download the Steamworks SDK from the partner site. Copy these into `desktop/steam/sdk/redistributable_bin/`, which Git ignores because Valve does not allow them in a public repo:
   - `win64/steam_api64.dll`
   - `osx/libsteam_api.dylib`
   - `linux64/libsteam_api.so`
4. For macOS, get an Apple Developer ID certificate. Without it Eden is only ad-hoc signed.

Without steps 2 and 3 the game still builds and runs. It leaves Steam off and says why in `eden.log`.

## 2. Build and try it

```sh
cd desktop
npm install
npm run pack          # this computer's system, into release/<system>
npm run smoke         # loads, plays, saves, is killed, resumes, finishes a match
npm run test:steam    # Linux: checks the Steam calls against a stand-in library
```

Build each system on that system. The Desktop workflow on GitHub does all three and keeps them as artifacts.

To try a build against real Steam, start the Steam client on an account that owns the app, then run the game with `EDEN_STEAM_APPID=<app id>`. That stops it from relaunching itself through Steam.

## 3. Settings on the partner site

**Depots.** Create three, in this order: Windows, macOS, Linux. Steam numbers them app ID + 1, + 2 and + 3, and the upload script expects that. If yours differ, change `depots` in `desktop/scripts/upload.mjs`.

**Launch options.**

| System            | Executable | Arguments      |
| ----------------- | ---------- | -------------- |
| Windows           | `Eden.exe` |                |
| macOS             | `Eden.app` |                |
| Linux and SteamOS | `eden`     | `--no-sandbox` |

Linux needs that argument because Steam runs games in a container where Chromium's own sandbox cannot start.

**Stats.** Add these before the achievements. Each is an INT, set by the client, starting at 0 and only ever going up: `WINS`, `RUNS`, `WICKETS`.

**Achievements.** There are 25. The names, texts and progress goals are in `desktop/steam/partner/achievements-definitions.csv` and `achievements-localization.csv`. The icons are in `desktop/steam/achievements`. Valve does not publish the exact import columns, so export a template from the achievements page and compare the headers first. Never rename an API name after release.

**Steam Cloud.** Use Auto-Cloud. The game needs no code for it. Allow 1 MB and 10 files a player.

| Root                | Subdirectory        | Pattern  | System  |
| ------------------- | ------------------- | -------- | ------- |
| `WinAppDataRoaming` | `Eden/save`         | `*.json` | Windows |
| `MacAppSupport`     | `Eden/save`         | `*.json` | macOS   |
| `LinuxHome`         | `.config/Eden/save` | `*.json` | Linux   |

To share saves between systems, make one cross-platform rule from the Windows row and add root overrides for the other two. This covers the career, scenario medals, the cup and the match in progress. Settings stay on each machine.

**Rich presence.** Upload `desktop/steam/partner/rich-presence.vdf`. Friends then see, for example, "IND 84/2 (9.3 of 20) at Marine Bay Stadium". [Valve's test page](https://steamcommunity.com/dev/testrichpresence) shows what an account is sending.

**Controller.** Choose full support with an Xbox layout. Every menu works without a mouse, and the prompts change with the device in use.

## 4. Store page

The text, content survey answers, AI disclosure and system requirements are in [store-page.md](../desktop/steam/partner/store-page.md). The images and the trailer poster are in `desktop/steam/store`, named after the slots they fill. The nine screenshots are in `screenshots`, in store order.

Two things to settle first:

- **The AI disclosure is required.** The survey covers anything players see or hear that was made with AI before release. Eden's commentary, sound effects and models all count.
- **Team names.** The kits, crests and players are invented, but 16 of the sides represent real countries. The other ten use the real names of the Indian Premier League teams, which are trademarks of the league and its clubs. Ask a lawyer whether either needs a licence where you sell. To rename a side, change `name` and `code` in `src/data/ipl.ts`, and the word on its shirt in `tools/players/garments/kit.py`.

To make the art again, start the dev server and run:

```sh
node tools/store/stills.mjs http://localhost:5173 tools/out/stills
node tools/store/capsules.mjs tools/out/stills
node tools/store/achievements.mjs
node tools/store/trailer.mjs http://localhost:5173   # needs a graphics card, about 10 minutes
```

The trailer is too large for Git. It lands in `desktop/steam/store/trailer.mp4`.

## 5. Upload

```sh
export STEAM_USER=<build account>
npm run upload -- beta --dry-run   # writes the build script and stops
npm run upload -- beta             # uploads and sets it live on the beta branch
```

Make a separate Steam account for builds, with only the "Edit App Metadata" and "Publish App Changes To Steam" permissions. Create the `beta` branch on the partner site first. Steam only lets a person set the default branch live.

The Desktop workflow can do the same. Run it by hand, and give it a branch name. It reads:

| Name                                                       | Kind     | What it is                                                             |
| ---------------------------------------------------------- | -------- | ---------------------------------------------------------------------- |
| `STEAM_APP_ID`                                             | Variable | The app ID                                                             |
| `STEAM_USER`                                               | Secret   | The build account's name                                               |
| `STEAM_CONFIG_VDF`                                         | Secret   | `config/config.vdf` in base64, from a SteamCMD that has logged in once |
| `STEAM_SDK_URL`                                            | Secret   | A private link to the SDK zip                                          |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`                     | Secret   | The Developer ID certificate as base64 `.p12`, and its password        |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Secret   | For notarising the Mac build                                           |

## 6. Order of events

1. Fill in the store page and send it for review. Allow 3 to 5 working days.
2. Publish it as "Coming soon". It has to stay up for at least two weeks before release.
3. Upload a build, play it from Steam on each system, and send the build for review. Allow another 3 to 5 working days, and send it at least a week before release.
4. Ask for the Steam Deck compatibility review on the same page.
5. Release.

## Not tested yet

These need the real app ID or hardware:

- The real Steam client. Achievements, stats, rich presence and the overlay pause have only run against the stand-in library.
- A Steam Deck. Eden picks Medium graphics, larger text and full screen there. Aim for a steady 30 fps or more at 1280 by 800.
- The Mac build with a player at the controls. Build machines have only run it unattended.
