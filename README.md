<img src="assets/icon.svg" width="64" height="64" alt="">

# Eden

A cricket game for the browser and desktop, presented like a TV broadcast. Pick any two of 26 teams: 16 countries and the ten sides of the Indian Premier League. Play against the computer or watch it play both sides.

**Play it at [eden.kindaworks.net](https://eden.kindaworks.net).**

![A batter lifting the ball over the leg side under lights at Marine Bay Stadium](docs/screenshot.jpg)

- Full T20 matches, 50-over one-day matches, or 2, 5 and 10 over games
- Ten scenarios to rescue or defend, with bronze, silver and gold medals
- The Championship Cup, for countries or for Indian Premier League sides: a group of four or six teams, semi-finals and a final, played over as many sittings as you like
- A six-lesson interactive tutorial with guided batting, running and bowling, then real-time timing practice
- Practice nets, with a read-out of your timing, contact, exit speed and direction after every stroke
- A photo mode, where you pose any player joint by joint, fly the camera anywhere and save the picture, or the whole scene as a file. [How it works](docs/PHOTO_MODE.md)
- Seven grounds with different pitch conditions, including Rome’s Colosseum with a grass oval, street cricket in a 12 × 40 m Mumbai alley at Gully (live side walls, boundaries at either end, four outfielders, keeper and bowler, with the full XI available to bat and bowl) and recreations of Lord’s in London (St John’s Wood Ground), the MCG in Melbourne (Yarra Park Stadium) and Newlands in Cape Town (Table Mountain Oval)
- Choose daylight or floodlights at any of the seven grounds. At night, dew settles on the side bowling second: the ball skids on, turns less and is harder to hold
- Batting on timing and direction, with 19 strokes that depend on the ball you get. On easy, the landing marker turns green when it is time to hit
- Bowling with a choice of ball, a landing marker and a release meter
- Powerplays, free hits, bowling limits, reviews with ball tracking and a sound trace, and super overs
- 187 player animation clips, including 16 ways to celebrate a wicket, reactions to missed chances and seven dejected walks back
- TV cameras, slow-motion replays, two commentators and a reacting crowd
- Every ball you have watched can be replayed from the pause menu or the scorecard, at any speed and from any angle, one at a time or as highlights
- A career record, 25 achievements, and matches you can leave and pick up later
- Full controller support, and Steam features on desktop
- Fills the screen and turns sideways on phones, where the browser allows it
- Installs from the browser as an app and plays offline

The players, kits, sponsors and most in-game ground names are fictional. Eden is not connected with any cricket board or league. All six grass grounds use the same boundary dimensions.

## Controls

Choose **Tutorial** from the main menu to play through the basics, or start with **Bowling only**. The first deliveries pause for your input. The last ball of each section uses Easy timing without pauses. You can repeat a lesson or leave from Pause. Tutorial balls don’t change your match settings, saved game or career.

|                                                  | Keyboard           | Gamepad      |
| ------------------------------------------------ | ------------------ | ------------ |
| Aim a shot (kept for that ball), move the marker | WASD or arrow keys | Left stick   |
| Hit along the ground, start and release the ball | Space              | A            |
| Loft                                             | K                  | B            |
| Defend                                           | L                  | X            |
| Move the batter across the crease                | Q, E (hold)        | LT, RT       |
| Down the pitch, back foot                        | V, F               | RB, LB       |
| Run, send back                                   | R, F               | Y, LB        |
| Choose a ball                                    | 1 to 5             | D-pad        |
| Set the field, next field plan                   | F, G               | LB, D-pad up |
| Review a decision                                | V                  | RB           |
| Switch batting camera                            | C                  | Back         |
| Skip a replay                                    | Enter              | A            |
| Simulate the over                                | N                  |              |
| Pause                                            | Esc                | Start        |
| In replays: previous ball, next ball             | B, N               | D-pad        |

On Easy the batter does most of the work of getting into line with the ball, on Medium some of it, and on Hard none.

In the practice nets, V or RB changes the bowler, Q and E or the D-pad change the ball, and G or up on the D-pad changes the length. Keys 1 to 5 go straight to a kind of bowler.

Every menu works with the D-pad, A and B, and LB and RB switch tabs. Touch screens get an on-screen stick and buttons.

## Run it

You need Node 22 or later.

```sh
npm install
npm run dev
```

| Command              | What it does                                                             |
| -------------------- | ------------------------------------------------------------------------ |
| `npm run build`      | Type-check and build to `dist`                                           |
| `npm test`           | Rules tests, plus 100 simulated matches to check scoring stays realistic |
| `npm run lint`       | Biome lint and format check. `npm run format` fixes what it can          |
| `npm run commentary` | Refresh the [commentary recordings](docs/COMMENTARY.md) catalog          |
| `npm run music`      | Rebuild the soundtrack from `tools/audio/compose.mjs`                    |

Git hooks run Biome and the type checker before each commit, and the tests before each push.

## How it fits together

- `src/sim` holds the laws, ball physics, batting, fielding and AI. It has no rendering code, so a whole match can run in a test.
- `src/game` plays a match on screen. `director.ts` is the script for each ball, and `camera.ts` has the shots. `nets.ts` is the same script with nobody in the field and nothing scored. `photo.ts`, `scene.ts` and `freecam.ts` are photo mode, and `posing.ts` in `src/render` has its sliders.
- `src/render` draws it with Three.js. `replay.ts` records the ball being played, and `tape.ts` packs it down to about 400 KB when the next one starts, so that a whole match fits in memory. Leaving a match lets the recordings go.
- `src/ui` and `src/audio` cover the graphics overlay and the sound.
- `tools/blender` builds the stadiums, `tools/trees` and `tools/crowd` what fills them, and `tools/players` the cricketers: heads, kit, and animation in `tools/players/motion`.
- `tools/textures` packs the large pictures for the graphics card.
- `tools/store` makes the store art, achievement icons and trailer from the running game.

To see the frame rate, frame times and rendering statistics while you play, set the performance monitor in Settings, Picture.

To play a full match at high speed in headless Chromium, start the dev server and run:

```sh
node tools/fullmatch.mjs http://localhost:5173 ind pak 20 1
```

To draw a scene saved from photo mode, run `node tools/scene.mjs http://localhost:5173 scene.json out.png`.

To see the scenarios, the cup and the nets at desktop and phone sizes, run `node tools/modes.mjs http://localhost:5173 <folder>`, which saves screenshots there.

## Large pictures

Pictures of 1024 by 1024 and up in `public/models` are packed as KTX2, which the graphics card reads as it is, so they take a quarter of the memory or less. The WebP files, and the pictures inside the GLB files, stay the originals, and each packed copy sits beside its original. After changing one, pack it again:

```sh
BASISU=<path to basisu 2.50> node tools/textures/pack.mjs
```

It needs [Basis Universal](https://github.com/BinomialLLC/basis_universal), and `tests/packed.test.ts` fails if a copy is out of date. The build leaves the packed originals out, and makes smaller copies for phones.

## Desktop and Steam

`desktop/` wraps the same game in Electron for Windows, macOS and Linux. It saves to disk, runs full screen, and connects to Steam when Steam's files are present.

```sh
cd desktop
npm install
npm start          # needs npm run build:web once first
npm run pack       # a finished build in release/<system>
npm run smoke      # plays the finished build from start to end, off screen
```

The [Desktop workflow](.github/workflows/desktop.yml) builds and tests all three systems. [docs/STEAM.md](docs/STEAM.md) covers the store page, app settings and uploads.

## Install and offline play

The website is a progressive web app. `src/sw.ts` is its service worker, and `vite.config.ts` gives it the list of files at build time. It does not run under `npm run dev`.

- In a browser tab, the grounds, teams and sounds you have played with are kept for playing offline.
- Once installed, the app downloads all of them in the background, about 250 MB, or 120 MB on a phone. It does not when the browser's data saver is on.
- A new version is picked up the next time the game opens online.

To check all of this against a build, run `npm run build && node tools/offline.mjs`.

## Deployment

Vercel builds `main`. Set `VITE_SENTRY_DSN` to turn on error reporting and match metrics. Add `SENTRY_AUTH_TOKEN` to upload source maps as well.

The match metrics are `match.started`, `match.resumed`, `match.ended` and `match.duration`. Each has the teams, ground, overs and difficulty, and the last two have an `outcome` of won, lost, watched, left ("Save and leave") or failed. The `mode` is play, watch, scenario or tournament. A match with no end is one where the player closed the game. `src/telemetry.ts` sends them. Nothing is sent for `?auto` runs or for players who turn reports off in Settings.

## Credits

Code is MIT licensed. Asset sources and licences are in [docs/CREDITS.md](docs/CREDITS.md).
