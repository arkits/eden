"""blender -b --factory-startup --python-exit-code 1 -P tools/blender/check_gi.py"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import env_gi
import numpy as np
from env_mesh import Scene


def sample(sun, night=False):
    scene = Scene()
    m = scene.material("M_Precast")
    # Green floor just above the proxy turf. A downward-facing white
    # overhang sees the floor but has no direct view of the sun.
    scene.quad(m, (-100, 0.2, -100), (-100, 0.2, 100), (100, 0.2, 100), (100, 0.2, -100), "25de25")
    scene.quad(m, (-1, 2, -1), (1, 2, -1), (1, 2, 1), (-1, 2, 1))
    lights = [{"pos": [0, 50, 0]}, {"pos": [0, 15, 15]}]
    env_gi.bake(scene, {"sun": sun, "lights": lights}, night, samples=512)
    light = 4 * (scene.groups["Precast", m].gi["_GI_NIGHT" if night else "_GI_DAY"].astype(float) / 255) ** 2
    return light[:4].mean(axis=0), light[4:].mean(axis=0)


floor, lit = sample((0, 1, 0))
_, shade = sample((0, -1, 0))
# The exposed floor should receive sky alone in the bake. The green
# reflection above it must grow stronger when direct sun hits the floor.
np.testing.assert_allclose(floor, [0.62, 0.78, 1.04], atol=0.08)
assert lit[1] > 2 * lit[0] and lit[1] > 1.6 * shade[1], (lit, shade)
_, floodlit = sample((0, 1, 0), night=True)
assert floodlit[1] > 2 * floodlit[0], floodlit
print("Cycles lighting checks passed.")
