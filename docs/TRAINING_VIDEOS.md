# Training & Calibration Videos

Offline video sources used to extract anonymized 3D skeletal trajectories (`Wholebody3d` + PyTorch spacetime IK onto `tools/players/rig.json`) and aggregate biomechanical measurements for Eden's motion pipeline (`public/models/players/neural.bin`, `tools/players/motion/*.json`).

All downloaded videos live only in the git-ignored local cache (`tools/.cache/cricket/`). No video, audio, or individual player likeness ships with the game.

## YouTube slow-motion & coaching videos (`tools/players/motion/yt_corpus.py`)

Cached locally in `tools/.cache/cricket/yt/` and extracted into `~/.cache/eden-motion/yt_corpus.npz` for Bowling Style MANN (`bowling.py`), AMP physics discriminators (`amp.py`) and the pose network that is not in the game (`mann.py`).

### Batting

| Cache file           | Title & link                                                                                                            | Window(s) used                                                  | Domain / label                                            | Also used by                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------- |
| `drive_cover_yt.mp4` | [Right hand batsman (Virat Kohli) front foot off drive spin — slow motion](https://www.youtube.com/watch?v=Xy1ntclhkZM) | `11.5–22.0 s`                                                   | `batting:drive_cover`                                     | `swing.py` / `swing.json` (`16.66 s`)                    |
| `strokes_yt.mp4`     | [Suryakumar Yadav's batting in slow motion](https://www.youtube.com/watch?v=PHSvFkki7Mk)                                | `21.0–26.0 s`, `33.5–37.2 s`, `37.0–41.0 s`                     | `batting:sweep`, `batting:drive_straight`, `batting:pull` | `swing.py` / `swing.json` (`23.12 s`, `35.42 s`, `38 s`) |
| `coach_NA.mp4`       | [You MUST KNOW this about YOUR HANDS when BATTING (CoachCricXI)](https://www.youtube.com/watch?v=Z29GQ8E3rxs)           | `142–149 s`, `188–195 s` (clipped to `0.2–4.5 s`, `5.5–10.2 s`) | `batting:cut`, `batting:drive_straight`                   | `swing.py` / `swing.json` (`144–147 s`, `191.17 s`)      |

### Bowling

| Cache file               | Title & link                                                                                                     | Window(s) used                               | Domain / label         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------- |
| `bowl_fast_higharm.mp4`  | [Stuart Broad Bowling Action in (Slow Motion)](https://www.youtube.com/watch?v=E9bRui-_OGc)                      | `4.0–14.0 s`, `16.0–28.0 s`                  | `bowling:fast_higharm` |
| `bowl_fast_sling.mp4`    | [Jasprit Bumrah Bowling action, Slow motion](https://www.youtube.com/watch?v=RcsNd_doXXw)                        | `1.0–14.0 s`                                 | `bowling:fast_sling`   |
| `bowl_fast_cartel.mp4`   | [Basic Fast Bowling Action @TheFastBowlingCartel](https://www.youtube.com/watch?v=l--oUDMarWU)                   | `6.0–20.0 s`, `25.0–42.0 s`                  | `bowling:fast_stock`   |
| `bowl_orthodox_side.mp4` | [Ravindra Jadeja side angle bowling action](https://www.youtube.com/watch?v=Q3B6V7MtxZo)                         | `1.0–14.0 s`                                 | `bowling:orthodox`     |
| `bowl_legspin_yt.mp4`    | [Shane Warne Best Ever Leg Spin Masterclass — Amazing Bowling Tips](https://www.youtube.com/watch?v=GvX6H7qHM68) | `15–45 s` clip (`2.0–16.0 s`, `16.0–31.0 s`) | `bowling:legspin`      |
| `bowl_offspin_yt.mp4`    | [Swann on Bowling — The Grip of the Off Spinner](https://www.youtube.com/watch?v=ovHMfdHvy30)                    | `6.0–24.0 s`, `25.0–44.0 s`                  | `bowling:offspin`      |

### Fielding & diving

| Cache file             | Title & link                                                                         | Window(s) used                               | Domain / label   |
| ---------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------- | ---------------- |
| `dive_fielding_yt.mp4` | [How to take a diving catch in cricket](https://www.youtube.com/watch?v=Ttaktire0iU) | `18.0–45.0 s`, `55.0–85.0 s`, `95.0–125.0 s` | `diving:dive_yt` |

### Catching (watched, not tracked)

The catches in `catches.mjs`, `dives.mjs` and `leaps.mjs` in `tools/players/motion/touch/` were posed by eye from frames of these.

| Cache file              | Title & link                                                                                               | Used for                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `catch_high_cv.mp4`     | [High Catching, Cricket Victoria](https://www.youtube.com/watch?v=8oX2eBvkhV8)                             | `catch_high`                                        |
| `catch_flat_cv.mp4`     | [Flat Catching, Cricket Victoria](https://www.youtube.com/watch?v=lX0zAzcZs4c)                             | `catch_chest`, `catch_waist`                        |
| `catch_masterclass.mp4` | [How To Catch The Ball In Cricket, Cricket Life Stories](https://www.youtube.com/watch?v=XZ8hJt99M4I)      | hands and give, all catches                         |
| `catch_slip_duzi.mp4`   | [Slip catching training with Coach Duzi](https://www.youtube.com/watch?v=SKFHTcusiBs)                      | stance, `catch_low`                                 |
| `catch_ecb.mp4`         | [Unbelievable Cricket Catches, England & Wales Cricket Board](https://www.youtube.com/watch?v=nHFWwCsskwk) | catches in matches, `catch_leap`, `catch_leap_back` |
| `dive_phillips.mp4`     | [Superman Catches: Glenn Phillips, New Zealand Cricket](https://www.youtube.com/watch?v=GgfrCDLfUyY)       | `dive_*`, `keep_take_*`, `catch_slip_*`             |
| `dive_cls.webm`         | [Diving Catches, Cricket Life Stories](https://www.youtube.com/watch?v=2Plr7cJjSdk)                        | take-off and landing                                |
| `dive_bt.webm`          | [Fielding Drills with Coaching Tips, BT Cricket Academy](https://www.youtube.com/watch?v=p8DvtZBayJs)      | take-off and landing                                |

### Ground fielding and throwing (watched, not tracked)

The clips in `ground.mjs` in `tools/players/motion/touch/` were posed by eye from frames of these.

| Title & link                                                                                                     | Used for                                    |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| [Michael Clarke Throwing Technique, Michael Clarke Cricket Academy](https://www.youtube.com/watch?v=n5239i-CLyc) | `throw_over`, `throw_turn`                  |
| [Ground Fielding, Cricket Victoria](https://www.youtube.com/watch?v=W3JM_kXQmoM)                                 | `pickup_run`, `pickup_still`, `throw_under` |
| [How To Gather & Pick-Up The Ball, Cricket Life Stories](https://www.youtube.com/watch?v=FO5gTQwWE20)            | `pickup_run`, `throw_under`                 |
| [Cricket Fielding Guide Part 2, CoachCricXI](https://www.youtube.com/watch?v=B4ee2svy5Lk)                        | `pickup_still`                              |
| [Popup Slide, baseballzonedotcom](https://www.youtube.com/watch?v=SWfpNp9gsxw)                                   | `slide_stop`                                |
| [How To Pop-Up Slide, CoachUp](https://www.youtube.com/watch?v=wMZkEfiFBxc)                                      | `slide_stop`                                |

### Holding the bat (watched, not tracked)

The way the bat hangs in `hold.mjs` in `tools/players/motion/touch/` was judged by eye from frames of these.

| Title & link                                                                                                                                                           | Used for                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| ["I do some weird stuff": Smith's batting quirks, cricket.com.au](https://www.youtube.com/watch?v=6xOzSQzvTX0)                                                         | `bat_idle`: the back of the bat to the front (0:30) |
| [Why Does Virat Kohli Tap His Bat? 😱 The Secret Revealed! 🏏 #shorts, CRIQZEN](https://www.youtube.com/watch?v=wm7gkUuO-vI)                                           | waiting between balls in the nets (0:10)            |
| [How To Bat In Cricket With The CORRECT Grip, Backlift & Set-Up - Technical Foundations Of Batting, CRICKET LIFE STORIES](https://www.youtube.com/watch?v=UxX4IQL03UU) | the grip                                            |

### Tapping the bat (watched and measured, not tracked)

`src/render/tapping.ts` and `Arms.tap` were timed and posed from frames of these, and `tapShape` in `src/audio/audio.ts` from the sound of the first.

| Title & link                                                                                                                        | Used for                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [Test Match Theatre at Lord's: That Final Over In Full, England & Wales Cricket Board](https://www.youtube.com/watch?v=5iWbB8ghyNU) | the stump camera on Crawley's bat (1:51 to 1:54): how often, how high, where the toe lands, and the knock |
| [How Virat Kohli plays spin at nets, Sandipan Banerjee](https://www.youtube.com/watch?v=mTGpI0A0XXw)                                | the bend from the waist with a tap, and the last one just before the bat goes up (0:19, 0:37)             |

### Walking off (watched, not tracked)

What the batters do in `walkoffs.mjs` in `tools/players/motion/touch/` was posed by eye from frames of these. The walking itself is from the CMU library below. The second and third pan over
still photographs, so they show poses and no timing.

| Title & link                                                                                                                     | Used for                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [World Cup Semi Final 2019, cric world](https://www.youtube.com/watch?v=Ie1zCazGD7I)                                             | bat under the arm (0:33), the look aside (0:05), the shake of the head (0:06), swinging the bat (0:03) |
| [Furious Virat Kohli Hit The Bat On Ground After Getting Out, Cricket Convey](https://www.youtube.com/watch?v=MVTlWlauF4Y)       | `bat_dejected_lash`, `bat_dejected_smash`                                                              |
| [Muhammad Haris Loses Temper After Dismissal – Breaks Bat in Frustration, Geo News](https://www.youtube.com/watch?v=wWWP7Bv3iT0) | `bat_dejected_rue`                                                                                     |
| [Zampa gets run-out, breaks bat, cricket.com.au](https://www.youtube.com/watch?v=dFnxU-KF1Gw) (still only)                       | `bat_dejected_smash`                                                                                   |
| [Smith beats the turf after getting out, PSL 2026](https://twitter.com/CallMeSheri1_/status/2049498655498096677)                 | `bat_dejected_smash`, toned down: one hand, and without stopping                                       |

### Walking out (watched, not tracked)

The walks in `entrances.mjs` in `tools/players/motion/touch/` were posed and timed by eye from frames of this.

| Title & link                                                                                 | Used for                                                                        |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Sehwag's Boxing Day onslaught, From the Vault](https://www.youtube.com/watch?v=U56VKM64KUo) | `bat_enter_whirl`, `bat_enter_glove` and the opening shot `abreast` (0:00-0:06) |

## Public-domain DVIDS videos (`tools/players/motion/extract.py`, `measure_field.py`, `boundary.py`)

Cached locally in `tools/.cache/cricket/` with SHA-256 verification. Use of these measurements does not imply U.S. Department of Defense endorsement.

| Cache file    | Title & page                                                                                                                                     | Direct MP4                                                                                                                          | Window(s) used                    | Domain / label                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------- |
| `arifjan.mp4` | [Team America Takes on Cricket Tournament (DVIDS 342661)](https://www.dvidshub.net/video/342661/team-america-takes-cricket-tournament)           | [DOD_101733205-720x406-800k.mp4](https://d34w7g4gy10iej.cloudfront.net/video/1406/DOD_101733205/DOD_101733205-720x406-800k.mp4)     | Frames `2840–2910`; `95.4–98.4 s` | `batting:loft_straight`, boundary leap arms                      |
| `raf.mp4`     | [BALTOPS Airmen, Fairford Locals Play Cricket (DVIDS 410900)](https://www.dvidshub.net/video/410900/baltops-airmen-fairford-locals-play-cricket) | [DOD_102537635-1024x576-1769k.mp4](https://d34w7g4gy10iej.cloudfront.net/video/1506/DOD_102537635/DOD_102537635-1024x576-1769k.mp4) | Frames `870–922`, `1455–1504`     | `batting:defend_front`, `bowling:bowl_fast`, keeper weight shift |

## Companion pose & motion-capture datasets

Used alongside the videos above during offline extraction and training (see [CREDITS.md](CREDITS.md#animation) for full license notes):

- **3,000-track cricket batting pose archive** (MIT): [MujtabaJunaid/Cricket-Shot-Pose-Estimation](https://github.com/MujtabaJunaid/Cricket-Shot-Pose-Estimation/tree/13dfd6db475fcf4f398d9cebd86c6450099b4d8c/data/processed) (`extract.py`, `capture.py`)
- **CMU Graphics Lab Motion Capture Database** (free for any use): [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu) via [MotionBuilder BVH conversion](https://sites.google.com/a/cgspeed.com/cgspeed/motion-capture/the-motionbuilder-friendly-bvh-conversion-release-of-cmus-motion-capture-database/readme-motionbuilder-2010-release) (`cmu.py`, `measure_field.py`, `reactions.py`, `boundary.py`, `umpire.py`, `touch/captured.mjs`)
- **Goalkeeper diving dataset**: [Monteiro et al. DataDivingGoalkeepers](https://github.com/rafaellmmonteiro/DataDivingGoalkeepers/tree/84dacd525aa5cd53f1c0bc82d0559b5e28c3b694/data) ([Scientific Reports paper](https://www.nature.com/articles/s41598-022-21508-6)) (`measure_keeper.py`)
