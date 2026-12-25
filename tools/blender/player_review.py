"""Two camera motion sheets and geometric floor clearance on the source GLB."""

import sys

sys.dont_write_bytecode = True
from math import degrees
import json
import numpy as np
from PIL import ImageDraw
from player_render import player, render, sheet, OUT, PUBLIC, bat

info = json.loads(((OUT if (OUT / "anims.json").exists() else PUBLIC) / "anims.json").read_text())
clips = "dive_L dive_R keep_take_L keep_take_R slide_stop pickup_run pickup_still catch_run keep_take keep_stump throw_over throw_under jog sprint bowl_run celebrate_run bat_run bat_slide bat_turn bowl_fast turn_left turn_right run_stop idle_2 idle_3".split()


def clearance(name, gear, n):
    common = ["Body", "Shoes", "Kit_Trousers", "Kit_Shirt", "Cap", "Head_A"]
    if gear == "keep":
        common += ["KeeperPad_R", "KeeperPad_L", "KeeperGlove_L", "KeeperGlove_R"]
    if gear == "bat":
        common += ["Pad_R", "Pad_L", "Glove_L", "Glove_R", "Helmet", "bat"]
    minimum = {}
    for i in range(n + 1):
        matrices = player.pose(name, i)
        skin = (matrices @ player.inv)[:, 1]
        lowest = {}
        for k, data, *_ in player.mesh:
            if k not in common:
                continue
            mats = np.einsum("ij,ijk->ik", data["WEIGHTS_0"], skin[data["JOINTS_0"]])
            y = np.einsum("ij,ij->i", mats[:, :3], data["POSITION"]) + mats[:, 3]
            lowest[k] = min(lowest.get(k, float("inf")), float(y.min()))
        for k, y in lowest.items():
            minimum.setdefault(k, []).append(y)
        if gear == "bat":
            m = matrices[player.idx["socket_bat"], 1]
            minimum.setdefault("bat", []).append(
                min((data["POSITION"] @ m[:3] + m[3]).min() for k, data, *_ in bat.mesh)
            )
    print(
        name,
        " ".join(
            "%s@%s %.1fmm" % (k, np.argmin(v), 1000 * min(v))
            for k, v in minimum.items()
            if min(v) < -0.0009 or k == "bat"
        ),
        flush=True,
    )
    assert all(min(v) >= -0.001 for v in minimum.values()), name + " turf penetration"
    if "--details" in sys.argv:
        for k, v in minimum.items():
            if k in ("bat", "Shoes") or min(v) < 0.055:
                print(k, " ".join("%d:%d" % (i, round(y * 1000)) for i, y in enumerate(v) if y <= 0.1))


def review(name):
    n = round(info[name]["duration"] * 30)
    dive = name.startswith(("dive_", "keep_take_"))
    gear = "keep" if name.startswith("keep") else "bat" if name.startswith("bat_") else "cap"
    if "--clear" in sys.argv:
        clearance(name, gear, n)
        return
    frames = np.linspace(0, n, 12).round().astype(int)
    if dive:
        frames = [0, 3, 7, 11, 15, 18, 21, 29, 41, 51, 60, 72]
    if name == "idle_3":
        frames = [0, 10, 14, 18, 22, 27, 31, 39, 46, 54, 63, 76]
    if name == "slide_stop":
        frames = [0, 6, 11, 15, 20, 24, 27, 34, 41, 46, 50, 58]
    if name.startswith("throw_"):
        frames = [0, 5, 9, 11, 14, 16, 17, 19, 21, 26, 30, 34]
    if name in ("pickup_run", "pickup_still", "catch_run"):
        frames = [0, 4, 6, 9, 11, 14, 16, 18, 21, 24, 27, n]
    images = []
    for angle in [0, 46, -90] if dive else [-90, -41]:
        for i in frames:
            yaw = degrees(info[name]["rootRotation"][i][1]) if "rootRotation" in info[name] else 0
            span = 2.58 if gear == "bat" or dive else 2.38
            im = render(
                246,
                218,
                angle - yaw,
                5,
                span,
                (0, 1.04, 0.16 if gear == "bat" else 0.04),
                name,
                i,
                gear=gear,
                aa=2,
            )
            ImageDraw.Draw(im).text((5, 4), f"{name}  {i}   {angle}°")
            images.append(im)
    sheet(name, images, 6)
    print(name, flush=True)


for name in [q for q in sys.argv[1:] if q in clips] or clips:
    review(name)
