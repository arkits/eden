"""blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/blender/player_build.py"""

import os
import sys

sys.dont_write_bytecode = True
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import subprocess

import bpy
from player_base import OUT, PUBLIC, ROOT, load
from player_cloth import kit, textures
from player_gear import gear
from player_human import faces, skeleton
from player_mesh import Model
from player_props import props

os.chdir(ROOT)
bpy.ops.wm.read_factory_settings(use_empty=True)
base = load()
model = Model()
skeleton(model, base[3])
if "--reuse" not in sys.argv:
    textures()
faces(model, base)
kit(model)
gear(model)
if "--still" not in sys.argv:
    from player_motion import animate

    animate(model)
model.export(OUT / "cricketer.glb")
models = ["cricketer"]
if "--motion-only" not in sys.argv:
    model.export(OUT / "cricketer_lod1.glb", True)
    props()
    models.extend(["cricketer_lod1", "bat", "ball"])
if "--still" not in sys.argv and "--review" not in sys.argv:
    subprocess.run(["node", "tools/blender/player_pack.mjs", *models], check=True)
    (OUT / "anims.json").replace(PUBLIC / "anims.json")
    subprocess.run(["node", "tools/blender/check_players.mjs"], check=True)
