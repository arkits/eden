"""python tools/blender/player_render.py [portrait | clip names]. Render generated GLBs offline."""

import sys

sys.dont_write_bytecode = True
import os
import ctypes as ct
import json
import struct
import subprocess
from io import BytesIO
from math import ceil, cos, radians, sin

import numpy as np
from PIL import Image, ImageDraw
from player_base import CACHE, OUT, PUBLIC, ROOT

osrc = ROOT / "tools/blender/player_raster.cpp"
dest = CACHE / "raster.so"
if not dest.exists() or osrc.stat().st_mtime > dest.stat().st_mtime:
    subprocess.run(["g++", "-std=c++17", "-O3", "-shared", "-fPIC", str(osrc), "-o", str(dest)], check=True)
lib = ct.CDLL(str(dest))


def ptr(a):
    return ct.c_void_p(a.ctypes.data)


DIR = OUT / "renders" if os.getenv("EDEN_PLAYER_OUT") else OUT.parent / "renders/players"
DIR.mkdir(parents=True, exist_ok=True)


class Asset:
    def __init__(self, name):
        path = OUT / (name + ".glb")
        if not path.exists():
            path = ROOT / "tools/out/players" / path.name
        raw = path.read_bytes()
        size = struct.unpack_from("<I", raw, 12)[0]
        g = json.loads(raw[20 : 20 + size])

        def read(i):
            view = g["bufferViews"][i]
            of = 28 + size + view.get("byteOffset", 0)
            return raw[of : of + view["byteLength"]]

        def acc(i):
            a = g["accessors"][i]
            return np.frombuffer(
                read(a["bufferView"]), {5126: "f", 5121: "B", 5123: "H", 5125: "I"}[a["componentType"]]
            ).reshape(a["count"], -1)

        self.g = g
        self.mesh = []
        self.anims = {}
        textures = [
            np.array(Image.open(BytesIO(read(im["bufferView"]))).convert("RGB")) for im in g.get("images", [])
        ]
        self.parents = {j: i for i, n in enumerate(g["nodes"]) for j in n.get("children", [])}
        self.idx = {n["name"]: i for i, n in enumerate(g["nodes"])}
        for n in g["nodes"]:
            if "mesh" not in n:
                continue
            for prim in g["meshes"][n["mesh"]]["primitives"]:
                data = {k: acc(v) for k, v in prim["attributes"].items()}
                ids = acc(prim["indices"]).astype("i").reshape(-1, 3)
                m = g["materials"][prim["material"]]
                t = m["pbrMetallicRoughness"].get("baseColorTexture")
                tex = textures[t["index"]] if t else np.full((1, 1, 3), 255, "B")
                self.mesh.append((n["name"], data, ids, tex))
        if "skins" in g:
            self.inv = acc(g["skins"][0]["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
        for anim in g.get("animations", []):
            tracks = self.anims[anim["name"]] = {}
            for ch in anim["channels"]:
                t = ch["target"]
                tracks[t["node"], t["path"]] = acc(anim["samplers"][ch["sampler"]]["output"])

    def pose(self, clip, i):
        tracks = self.anims.get(clip, {})
        matrices = []
        for j, n in enumerate(self.g["nodes"][: len(self.inv)]):
            t = tracks[j, "translation"][i] if (j, "translation") in tracks else n["translation"]
            x, y, z, w = tracks[j, "rotation"][i] if (j, "rotation") in tracks else (0, 0, 0, 1)
            mat = np.array(
                [
                    [1 - 2 * y * y - 2 * z * z, 2 * x * y - 2 * z * w, 2 * x * z + 2 * y * w, t[0]],
                    [2 * x * y + 2 * z * w, 1 - 2 * x * x - 2 * z * z, 2 * y * z - 2 * x * w, t[1]],
                    [2 * x * z - 2 * y * w, 2 * y * z + 2 * x * w, 1 - 2 * x * x - 2 * y * y, t[2]],
                    [0, 0, 0, 1],
                ],
                "f",
            )
            matrices.append(matrices[self.parents[j]] @ mat if j else mat)
        return np.array(matrices)


def view(a, el):
    a = radians(a)
    el = radians(el)
    return np.array(
        [
            [cos(a), 0, -sin(a)],
            [-sin(el) * sin(a), cos(el), -sin(el) * cos(a)],
            [sin(a) * cos(el), sin(el), cos(a) * cos(el)],
        ],
        "f",
    )


def render(
    w,
    h,
    angle=0,
    el=0,
    span=2,
    center=(0, 0.9, 0),
    clip="",
    frame=0,
    head="A",
    gear="bat",
    team="ind",
    prop=None,
    aa=2,
):
    w *= aa
    h *= aa
    image = np.zeros((h, w, 3), "B")
    depth = np.full((h, w), -100, "f")
    image[:] = np.linspace([49, 65, 86], [153, 171, 184], h).reshape(h, 1, 3)
    camera = view(angle, el)
    scale = h / span
    matrices = player.pose(clip, frame)
    skin = matrices @ player.inv
    common = ["Kit_Shirt", "Kit_Trousers", "Body", "Shoes", "Head_" + head]
    if gear == "bat":
        common += ["Helmet", "Pad_R", "Pad_L", "Glove_L", "Glove_R"]
    if gear == "keep":
        common += ["Cap", "KeeperPad_L", "KeeperPad_R", "KeeperGlove_L", "KeeperGlove_R"]
    if gear == "cap":
        common += ["Cap"]
    if gear == "ump":
        common += ["Umpire_Hat"]
    show_ball = (
        clip == "bowl_run" or clip == "bowl_fast" and frame <= 21 or clip == "bowl_spin" and frame <= 31
    )
    for source in (
        [prop] if prop else [player] + ([bat] if clip and gear == "bat" else [ball] if show_ball else [])
    ):
        for n, data, ids, tex in source.mesh:
            if source == player and n not in common:
                continue
            if team != "ind" and n.startswith("Kit_"):
                tex = teams[team, n]
            p = data["POSITION"]
            norm = data["NORMAL"]
            if source == player:
                mats = np.einsum("ij,ijkl->ikl", data["WEIGHTS_0"], skin[data["JOINTS_0"]])
                p = np.einsum("ijk,ik->ij", mats[:, :3, :3], p) + mats[:, :3, 3]
                norm = np.einsum("ijk,ik->ij", mats[:, :3, :3], norm)
            elif not prop:
                m = matrices[player.idx["socket_bat" if source == bat else "socket_ball"]]
                p = p @ m[:3, :3].T + m[:3, 3]
                norm = norm @ m[:3, :3].T
            p = (p - center) @ camera.T
            p[:, 0] = p[:, 0] * scale + w / 2
            p[:, 1] = -p[:, 1] * scale + h / 2
            vertices = np.ascontiguousarray(
                np.hstack((p, norm @ camera.T, data["COLOR_0"], data["TEXCOORD_0"])), "f"
            )
            lib.raster(
                w,
                h,
                ptr(image),
                ptr(depth),
                ptr(vertices),
                len(ids),
                ptr(ids),
                tex.shape[1],
                tex.shape[0],
                ptr(tex),
            )
    lib.shade(w, h, ptr(image), ptr(depth), ct.c_float(scale))
    return Image.fromarray(image).resize((w // aa, h // aa), Image.Resampling.LANCZOS)


def sheet(path, images, cols):
    w, h = images[0].size
    out = Image.new("RGB", (w * cols, h * ceil(len(images) / cols)))
    for i, im in enumerate(images):
        out.paste(im, (i % cols * w, i // cols * h))
    out.save(DIR / (path + ".jpg"), quality=95)


def portraits():
    sheet("views", [render(610, 850, a, gear="bat") for a in (0, 65, 120, 180)], 4)
    sheet(
        "kits",
        [
            render(601, 820, a, head=h, gear=g, team=t)
            for a, h, g, t in [
                (0, "B", "cap", "ind"),
                (32, "C", "keep", "pak"),
                (0, "F", "ump", "ump"),
                (180, "E", "cap", "pak"),
            ]
        ],
        4,
    )
    sheet("faces", [render(460, 490, 10, 0, 0.303, (0, 1.677, 0.06), head=h, gear="") for h in "ABCDEF"], 3)
    sheet(
        "headgear",
        [
            render(460, 490, a, 0, 0.35, (0, 1.67, 0.06), head="D", gear=g)
            for a, g in [(0, "bat"), (75, "bat"), (15, "cap")]
        ],
        3,
    )
    sheet("willow", [render(230, 790, a, 0, 0.95, (0, 0.43, 0), prop=bat) for a in (0, 75, 180)], 3)
    sheet("leather", [render(430, 430, a, 22, 0.09, (0, 0, 0), prop=ball) for a in (0, 60)], 2)
    if player.anims:
        sheet(
            "sleeves",
            [
                render(450, 540, a, 2, 0.701, (-0.18, 1.508, 0.1), "celebrate_fist", 26, head="C", gear="cap")
                for a in [0, -55, 86, 170]
            ],
            4,
        )
        sheet(
            "caps",
            [render(355, 410, 7, 1, 0.315, (0, 1.68, 0.06), "idle", 8, head=h, gear="cap") for h in "ABCDEF"],
            3,
        )
        sheet(
            "grip",
            [
                render(420, 500, a, 4, 0.43, (-0.39, 0.782, -0.04), "bat_stance", 10, gear="bat")
                for a in [0, 55, -80, 139]
            ],
            4,
        )
        sheet(
            "bowler_angle",
            [
                render(330, 440, 0, 5, 2.3, (0, 0.99, 0), k, i, gear="bat")
                for k in ["bat_stance", "drive_cover", "drive_straight", "sweep"]
                for i in [7, 12, 15, 22]
            ],
            4,
        )
        sheet(
            "detail",
            [
                render(480, 565, a, 2, 0.89, (0, 1.452, 0.025), k, i, gear=g)
                for k, i, g, a in [
                    ("bowl_fast", 21, "", -72),
                    ("bowl_spin", 31, "", 5),
                    ("drive_straight", 12, "bat", -46),
                    ("sprint", 5, "cap", 21),
                ]
            ],
            4,
        )


def clip_sheet(name):
    n = len(next(iter(player.anims[name].values()))) - 1
    gear = (
        "bat"
        if name.startswith("bat_") or name in shots
        else "keep"
        if name.startswith("keep")
        else "ump"
        if name.startswith("ump")
        else "cap"
    )
    frames = np.linspace(0, n, 10).round().astype(int)
    if name in shots:
        frames = [0, 5, 8, 10, 12, 14, 17, 22, 28, 42]
    if name == "bowl_fast":
        frames = [0, 5, 9, 13, 17, 19, 21, 23, 27, 36]
    if name == "bowl_spin":
        frames = [0, 7, 13, 19, 25, 28, 31, 34, 40, 53]
    angle = (
        -53 if gear == "bat" else -72 if name.startswith("bowl") or name in ("jog", "sprint", "walk") else 26
    )
    span = 2.69 if gear == "bat" else 2.43
    if name.startswith(("dive_", "keep_take_")):
        span = 3.08
    images = []
    for i in frames:
        im = render(
            254, 290, angle, 5, span, (0, 1.1, 0), name, i, gear=gear, team="ump" if gear == "ump" else "ind"
        )
        d = ImageDraw.Draw(im)
        d.text((6, 4), name + " / " + str(i))
        images.append(im)
    sheet(name, images, 5)


player = Asset("cricketer_lod1" if "--lod" in sys.argv else "cricketer")
bat = Asset("bat")
ball = Asset("ball")
teams = {
    (code, n): np.array(Image.open(PUBLIC / f"kit_{code}_{n[4:].lower()}.webp").convert("RGB"))
    for code in ("pak", "ump")
    for n in ("Kit_Shirt", "Kit_Trousers")
}
if __name__ == "__main__":
    shots = [
        k for k, v in json.loads((PUBLIC / "anims.json").read_text()).items() if "contact" in v["events"]
    ]
    if "--lod" in sys.argv:
        DIR = DIR / "lod1"
        DIR.mkdir(exist_ok=True)
    args = sys.argv[1:]
    if not args or "portrait" in args:
        portraits()
    for name in player.anims:
        if not args or name in args:
            clip_sheet(name)
