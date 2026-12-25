## Stadiums, props and crowd

The stadium geometry, skyline facades, foliage, seats, props, crowd bodies, clothing, poses and accessories are original procedural assets made for Eden.

The stadiums use CC0 1K diffuse and OpenGL normal maps from [Poly Haven](https://polyhaven.com/license). The source downloader caches the provider metadata and verifies the downloads.

- [Concrete Layers 02](https://polyhaven.com/a/concrete_layers_02) and [Concrete Pavers 03](https://polyhaven.com/a/concrete_pavers_03)
- [Red Bricks 04](https://polyhaven.com/a/red_bricks_04) and [Brick Pavement 02](https://polyhaven.com/a/brick_pavement_02)
- [Red Sandstone Wall](https://polyhaven.com/a/red_sandstone_wall) and [Sandstone Blocks 04](https://polyhaven.com/a/sandstone_blocks_04)
- [Grass Ground](https://polyhaven.com/a/grass_ground)

The outfield and pitch use [Grass 005](https://ambientcg.com/view?id=Grass005) and [Ground 054](https://ambientcg.com/view?id=Ground054) from ambientCG, also CC0.

## Cricketers and equipment

Every player is invented. The faces, kit and equipment were designed on reference sheets made with GPT Image through [ElevenLabs](https://elevenlabs.io) (`tools/players/ref/`), then modelled and textured by the scripts in `tools/players/`. No real person was used as a reference.

Heads and bodies start from the CC0 MakeHuman hm08 mesh and its shape targets, distributed with [MPFB 2.0.18](https://extensions.blender.org/add-ons/mpfb/) by the MakeHuman community, Data Collection AB, Joel Palmius and Jonas Hauquier.

## Animation

The running cycles (sprint, jog, run-up, running between the wickets) are motion capture from the [Carnegie Mellon University Graphics Lab database](http://mocap.cs.cmu.edu), which is free for any use. The data was created with funding from NSF EIA-0196217. `tools/players/motion/cmu.py` converts it.

All other movement was generated with [NVIDIA Kimodo](https://github.com/nv-tlabs/kimodo) (Kimodo-SOMA-RP v1.2, NVIDIA Open Model License) from key poses posed for each stroke, delivery and catch, then retargeted, planted and fitted with a bat by `tools/players/motion/`. Its text encoder is Built with Meta Llama 3. Meta Llama 3 is licensed under the Meta Llama 3 Community License, Copyright © Meta Platforms, Inc. All Rights Reserved. The key poses were measured from reference sheets with RTMW3D through [rtmlib](https://github.com/Tau-J/rtmlib) (Apache 2.0). None of these models ship with the game.

## Sound

The music is original, synthesised by `tools/audio/compose.mjs`. Sound effects and commentary were generated with [ElevenLabs](https://elevenlabs.io).

## Type

[Barlow Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, under the SIL Open Font License.
