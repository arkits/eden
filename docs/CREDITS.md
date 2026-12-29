## Stadiums, props and crowd

The stadium geometry, skyline facades, seats, props and accessories are original procedural assets made for Eden.

The stadiums use CC0 1K diffuse, roughness and OpenGL normal maps from [Poly Haven](https://polyhaven.com/license). The source downloader caches the provider metadata and verifies the downloads.

- [Concrete Layers 02](https://polyhaven.com/a/concrete_layers_02) and [Concrete Pavers 03](https://polyhaven.com/a/concrete_pavers_03)
- [Red Bricks 04](https://polyhaven.com/a/red_bricks_04) and [Brick Pavement 02](https://polyhaven.com/a/brick_pavement_02)
- [Red Sandstone Wall](https://polyhaven.com/a/red_sandstone_wall) and [Sandstone Blocks 04](https://polyhaven.com/a/sandstone_blocks_04)
- [Grass Ground](https://polyhaven.com/a/grass_ground)

The outfield and pitch use [Grass 005](https://ambientcg.com/view?id=Grass005) and [Ground 054](https://ambientcg.com/view?id=Ground054) from ambientCG, also CC0.

Tree bark and leaves use CC0 material from Poly Haven: [Island Tree 01](https://polyhaven.com/a/island_tree_01), [Jacaranda Tree](https://polyhaven.com/a/jacaranda_tree) and [Fir Tree 01](https://polyhaven.com/a/fir_tree_01) by Rob Tuytel and Rico Cilliers, Japanese Camphor Bark by Charlotte Baglioni, and Palm Tree Bark by Dimitrios Savva and Rico Cilliers.

Spectators use the CC0 MakeHuman hm08 mesh and MPFB 2.0.18 shape targets credited below. Their portraits and fabrics are original GPT Image creations for Eden, and their clothing, hair, accessories and fan props were modelled for Eden. Their movement is keyed in `tools/crowd/moves.py`.

## Physics

Ball bounces, wickets and collisions run on [Rapier](https://rapier.rs) (Apache 2.0).

## Pictures

The large pictures are packed and unpacked with [Basis Universal](https://github.com/BinomialLLC/basis_universal) 2.50 by Binomial LLC (Apache 2.0), which includes [Zstandard](https://github.com/facebook/zstd) (BSD). `tools/textures/transcoder.sh` builds `src/render/basis.wasm` from their unchanged source.

## Cricketers and equipment

Every player is invented. The faces, kit and equipment were designed on reference sheets made with GPT Image through [ElevenLabs](https://elevenlabs.io) (`tools/players/ref/`), then modelled and textured by the scripts in `tools/players/`. No real person was used as a reference.

Heads and bodies start from the CC0 MakeHuman hm08 mesh and its shape targets, distributed with [MPFB 2.0.18](https://extensions.blender.org/add-ons/mpfb/) by the MakeHuman community, Data Collection AB, Joel Palmius and Jonas Hauquier.

The shapes of heads A to H come from [ICT-FaceKit](https://github.com/ICT-VGL/ICT-FaceKit) by the USC Institute for Creative Technologies (MIT), a face model built from many scans. It is fitted to our own pictures of invented people, with the help of the [MediaPipe](https://github.com/google-ai-edge/mediapipe) face landmarker (Apache 2.0), which does not ship with the game.

The folds of the shirt and trousers are measured from three 3D scans in [HSRD-100](https://huggingface.co/datasets/digitalrealitylab/HSRD-100) by Digital Reality Lab, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We changed them: only the relief of the cloth is used, never the people's faces or colours. See `tools/players/garments/scans/README.md`.

## Animation

The running cycles (sprint, jog, run-up, running between the wickets) are motion capture from the [Carnegie Mellon University Graphics Lab database](http://mocap.cs.cmu.edu), which is free for any use. The data was created with funding from NSF EIA-0196217. `tools/players/motion/cmu.py` converts it.

The pickup, catch and return throw use measurements from CMU trials 26_09, 33_01, 34_01 and 141_11, using Bruce Hahne’s [MotionBuilder BVH conversion](https://sites.google.com/a/cgspeed.com/cgspeed/motion-capture/the-motionbuilder-friendly-bvh-conversion-release-of-cmus-motion-capture-database/readme-motionbuilder-2010-release). These are general pickup and ball-handling captures.

The standing and running catches were posed by eye from coaching films, chiefly [High Catching](https://www.youtube.com/watch?v=8oX2eBvkhV8) and [Flat Catching](https://www.youtube.com/watch?v=lX0zAzcZs4c) by Cricket Victoria. The diving and leaping ones were posed by eye from [Superman Catches](https://www.youtube.com/watch?v=GgfrCDLfUyY) by New Zealand Cricket and [Unbelievable Cricket Catches](https://www.youtube.com/watch?v=nHFWwCsskwk) by the England and Wales Cricket Board. The ground fielding and throws were posed by eye, chiefly from [Michael Clarke Throwing Technique](https://www.youtube.com/watch?v=n5239i-CLyc) and [Ground Fielding](https://www.youtube.com/watch?v=W3JM_kXQmoM) by Cricket Victoria. No footage or tracking of it ships with the game. See [TRAINING_VIDEOS](TRAINING_VIDEOS.md).

The celebration and appeal clips use the same CMU library and BVH conversion. Trials 79_69 and 142_09 supply joyful gestures, and 141_22 supplies a high-five. Eden combines an overhead reach from 13_10 with the turning hop from 83_54 for the bowler’s appeal.

The batters' celebrations after a four or six use the same library: 79_69 for the roar and fist pump, 142_09 for the leap and 141_23, a handshake, for the glove punch. The arms in the leap follow a batter measured in [Team America Takes on Cricket Tournament](https://www.dvidshub.net/video/342661/team-america-takes-cricket-tournament), a public-domain video by Sgt. Woodbridge Dean Bullock via DVIDS. Use of these measurements does not imply U.S. Department of Defense endorsement.

The walks back after getting out are from the same library: 142_15, 91_14, 142_13, 142_05 and 91_17, sad, relaxed and hurried walks. The time it takes to raise the bat and beat the ground with it is from 79_01, somebody chopping wood.

The umpires use [CMU captures](https://mocap.cs.cmu.edu/) of traffic direction (13_27), hand signals (15_11), basketball signals (31_01) and waving (141_16), adapted to the [MCC umpire signals](https://lawsofcricket.lords.org/umpire-signals) and [ICC player review protocol](https://www.icc-cricket.com/news/mens-test-match-appendix-d-decision-review-system-drs-and-third-umpire-protocol-3-player-review).

The bowling delivery and wicketkeeper’s preparatory weight shift are measured from [BALTOPS Airmen, Fairford Locals Play Cricket](https://www.dvidshub.net/video/410900/baltops-airmen-fairford-locals-play-cricket), a public-domain video by Airman 1st Class Lauren O’Connor, 2nd Bomb Wing, via DVIDS. Use of these measurements does not imply U.S. Department of Defense endorsement.

The sideways push-off of the diving catches that the current ones were drawn over uses the median lateral displacement measured across 106 trials from [Monteiro et al.’s soccer goalkeeper dataset](https://github.com/rafaellmmonteiro/DataDivingGoalkeepers/tree/84dacd525aa5cd53f1c0bc82d0559b5e28c3b694/data) ([study](https://www.nature.com/articles/s41598-022-21508-6)). Eden ships the fitted motion. The original recordings and analysis code stay with the authors.

Batting follow-throughs use median wrist and elbow paths measured from [Mujtaba Junaid’s cricket pose files](https://github.com/MujtabaJunaid/Cricket-Shot-Pose-Estimation/tree/13dfd6db475fcf4f398d9cebd86c6450099b4d8c/data/processed) ([MIT license](https://github.com/MujtabaJunaid/Cricket-Shot-Pose-Estimation/blob/13dfd6db475fcf4f398d9cebd86c6450099b4d8c/LICENSE)). The offline tool keeps aggregate measurements only.

The batters' arms and hands follow measurements taken from slow-motion film of Virat Kohli, Suryakumar Yadav and a coaching lesson on YouTube, listed in the [player spec](PLAYER_SPEC.md#arms-and-hands-from-film). Only a table of rounded directions and distances is kept. The films, their owners and the players have no part in this game.

The neural runtime controllers in `public/models/players/neural.bin` (the Bowling Style MANN and AMP physics reactions) additionally train offline on anonymized 3D skeletal trajectories and aggregate per-style measurements extracted via `tools/players/motion/yt_corpus.py` from those batting films plus slow-motion bowling and fielding coaching clips on YouTube (listed in [TRAINING_VIDEOS.md](TRAINING_VIDEOS.md), cached locally in git-ignored `tools/.cache/cricket/yt/`). No video, audio, or individual player likenesses ship with the game.

The remaining base motion was generated with [NVIDIA Kimodo](https://github.com/nv-tlabs/kimodo) (Kimodo-SOMA-RP v1.2, NVIDIA Open Model License) from key poses posed for each stroke, delivery and catch, then retargeted, planted and fitted with a bat by `tools/players/motion/`. Its text encoder is Built with Meta Llama 3. Meta Llama 3 is licensed under the Meta Llama 3 Community License, Copyright © Meta Platforms, Inc. All Rights Reserved. The key poses were measured from reference sheets with RTMW3D through [rtmlib](https://github.com/Tau-J/rtmlib) (Apache 2.0). None of these models ship with the game.

## Sound

The music is original, synthesised by `tools/audio/compose.mjs`. Sound effects and commentary were generated with [ElevenLabs](https://elevenlabs.io).

## Type

[Barlow Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, under the SIL Open Font License.

The fictional sponsors use [Orbitron](https://github.com/theleagueof/orbitron), [Pacifico](https://github.com/googlefonts/Pacifico), [Archivo Black](https://github.com/Omnibus-Type/ArchivoBlack), [Cinzel](https://github.com/NDISCOVER/Cinzel), [Fraunces](https://github.com/undercasetype/Fraunces), [Chakra Petch](https://github.com/m4rc1e/Chakra-Petch) and Alfa Slab One under the SIL Open Font License, and Permanent Marker under Apache 2.0. Only the rendered designs ship with the game.
