"""Original field uniforms. All colour separation is independent of lighting."""

import sys, os

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
from pattern import *
from sponsors import boards, lockup, mark
from PIL import Image, ImageDraw, ImageFont


def text(im, label, centre, size, ink, outline=None, tracking=11):
    font = ImageFont.truetype(
        "node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff", 280
    )
    layer = Image.new("RGBA", (2300, 400))
    draw = ImageDraw.Draw(layer)
    for i, ch in enumerate(label):
        x = 12 + font.getlength(label[: i + 1]) - font.getlength(ch) + tracking * i
        draw.text((x, 2), ch, fill=ink, font=font, stroke_width=5 if outline else 0, stroke_fill=outline)
    layer = layer.crop(layer.getbbox()).resize(size, Image.Resampling.LANCZOS)
    im.paste(layer, (round(centre[0] - size[0] / 2), round(centre[1] - size[1] / 2)), layer)


def crest(im, x, y, main, edge, accent):
    # An invented badge: three tapered wickets under a rising star,
    # enclosed by a double rhombus with clipped corners.
    d = ImageDraw.Draw(im)
    for size, c in [(1, "#f7e1a5"), (0.938, edge), (0.815, accent), (0.775, edge)]:
        d.polygon(
            [
                (x + int(a * size), y + int(b * size))
                for a, b in [(0, -110), (98, -62), (84, 45), (0, 103), (-84, 45), (-98, -62)]
            ],
            fill=c,
        )
    for i in range(3):
        x1 = x + 26 * (i - 1)
        d.polygon(
            [(x1 - 9, y - 13), (x1 + 9, y - 13), (x1 + 6, y + 37), (x1, y + 45), (x1 - 6, y + 37)],
            fill=main,
        )
    a = np.arange(10) * np.pi / 5
    r = np.where(np.arange(10) % 2 == 0, 23, 10)
    d.polygon(list(zip(x + np.sin(a) * r, y - 43 - np.cos(a) * r)), fill="#ffe3a0")
    d.line([(x - 45, y + 32), (x, y + 62), (x + 45, y + 32)], width=5, fill=accent)
    for i in [-1, 1]:
        d.ellipse((x + 37 * i - 5, y - 45, x + 37 * i + 5, y - 35), fill=accent)


def rgb(h):
    return np.asarray(list(bytes.fromhex(h[1:])), dtype="f")


NATIONS = {
    "ind": ("INDIA", "#ffad50"),
    "pak": ("PAKISTAN", "#f5f5da"),
    "aus": ("AUSTRALIA", "#073e32"),
    "eng": ("ENGLAND", "#ffffff"),
    "sa": ("SOUTH AFRICA", "#ffdf67"),
    "nz": ("NEW ZEALAND", "#eeeeef"),
}

# The sides added since. Word on the chest and its ink, then main, dark, sleeve, trim and light cloth,
# the weave, and whose sponsor they share. The words are places: no club badge or lettering is copied.
SIDES = {
    "sl": ("SRI LANKA", "#ffd95c", "#1f3f9e", "#12235f", "#f5c32c", "#ffe591", "#5c86e0", "diamond", "sa"),
    "ban": ("BANGLADESH", "#fdf6ee", "#0b6b4a", "#053a2a", "#e2263a", "#ffb3ae", "#46b98a", "band", "nz"),
    "wi": ("WEST INDIES", "#ffd566", "#7d1536", "#4a0a20", "#f2b632", "#ffe08c", "#c9557c", "sa", "pak"),
    "afg": ("AFGHANISTAN", "#ffffff", "#1666c9", "#0c3a80", "#d4202f", "#ffffff", "#6db2ff", "pin", "eng"),
    "zim": ("ZIMBABWE", "#ffe169", "#d22b2b", "#8f1519", "#f7cf2d", "#fff0a0", "#ffb27a", "pak", "sa"),
    "ire": ("IRELAND", "#ffffff", "#2f9e57", "#146b38", "#1b2f6b", "#d9f7df", "#8fe0a6", "band", "ind"),
    "sco": ("SCOTLAND", "#ffffff", "#1f2f66", "#101a3f", "#8c5bd0", "#e6d8ff", "#7f9be8", "diamond", "eng"),
    "ned": ("NETHERLANDS", "#ffffff", "#f47a1c", "#c24f08", "#1d3a86", "#ffd7a8", "#ffc07a", "pin", "aus"),
    "nep": ("NEPAL", "#ffffff", "#c81e3e", "#8a1029", "#17357f", "#ffd0d8", "#ff8fa3", "sa", "pak"),
    "usa": ("USA", "#ffffff", "#15284f", "#0a1430", "#c8283c", "#ffffff", "#6f93d6", "pin", "nz"),
    "csk": ("CHENNAI", "#14306e", "#ffd21f", "#e09a10", "#1d3f8f", "#fff0a8", "#2f62c0", "diamond", "aus"),
    "mi": ("MUMBAI", "#f0cd7c", "#0a5bb5", "#06336f", "#d9b25a", "#f3dc9a", "#4fa4f0", "band", "ind"),
    "rcb": ("BENGALURU", "#f3d27e", "#c8102e", "#3a0a12", "#1b1b20", "#e0b252", "#e0b252", "diamond", "eng"),
    "kkr": ("KOLKATA", "#f4cf6a", "#4a2a86", "#26124f", "#d8a93a", "#f3dc8e", "#8f6fd0", "pin", "sa"),
    "srh": ("HYDERABAD", "#fff3e2", "#f9622a", "#c93a10", "#1c1c20", "#ffc27a", "#ffb070", "sa", "aus"),
    "dc": ("DELHI", "#ffffff", "#2a62c9", "#17357c", "#dd2c3f", "#f5f7ff", "#6aa2ff", "pak", "nz"),
    "rr": ("RAJASTHAN", "#ffffff", "#ea3b96", "#b01a6c", "#1f3a93", "#ffc0e0", "#8fa8f0", "band", "ind"),
    "pbks": ("PUNJAB", "#ffffff", "#dd1f2d", "#9a0f1e", "#c9ccd6", "#f4e0a8", "#ffc4c4", "pin", "pak"),
    "gt": ("GUJARAT", "#e8cf96", "#1c2c4c", "#0c1526", "#b99a5b", "#e5cf9c", "#5d86b8", "diamond", "nz"),
    "lsg": ("LUCKNOW", "#ffffff", "#23a9dd", "#0d6ba8", "#f26a2a", "#e8fbff", "#9fe6ff", "band", "eng"),
}
NATIONS |= {code: side[:2] for code, side in SIDES.items()}
WEAVE = {code: side[7] for code, side in SIDES.items()}
SPONSOR = {code: side[8] for code, side in SIDES.items()}
# Shirts too light for white print.
PALE = {"aus", "csk"}
# Short words would be stretched out of shape by the full width of the chest.
WIDTH = {3: 760, 5: 1175, 6: 1290}


def chest_art(image, code, dark, flash):
    # Screen print the badge and lettering in the plane of the chest,
    # then inverse-map it to the actual relaxed cutting table.
    from bake import raster

    pat = jersey(1)
    mesh = np.fromfile(OUT / "Shirt.POSITION", "f").reshape(-1, 3)
    region = triangulate(pat.f[: 36 * 40])
    uv = pat.uv * 2
    x, y = raster(2048, uv, region, mesh[: len(pat.p), :2], 0).transpose(2, 0, 1)
    canvas = Image.new("RGBA", (2048, 1400))
    if code != "ump":
        word, ink = NATIONS[code]
        white = "#fffbee" if code not in PALE else ink
        logo = lockup(SPONSOR.get(code, code), white, flash, 1170).resize((912, 184), Image.Resampling.LANCZOS)
        canvas.alpha_composite(logo, (568, 625))
        text(
            canvas,
            word,
            (1024, 1050),
            (WIDTH.get(len(word), 1380), 301),
            ink,
            "#ffda56" if code in PALE else dark,
            25 if code == "ind" else 8,
        )
    else:
        text(canvas, "UMPIRE", (1024, 1050), (1030, 230), "#f6f6f8", dark)
    crest(canvas, 1469, 450, "#fff9ea", dark, flash)
    a = np.uint8(canvas)
    i = (1024 + x * 4800).astype(int)
    j = (450 + (1.386 - y) * 4800).astype(int)
    region = (i > 0) & (i < 2048) & (j > 0) & (j < 1400)
    layer = np.zeros((2048, 2048, 4), "B")
    layer[region] = a[j[region], i[region]]
    tag = Image.fromarray(layer)
    image.paste(tag, (0, 0), tag)


def classic(shirt):
    """Poplin shirt and belted khaki trousers for the bowler's end umpire."""
    N = 2048
    if shirt:
        im = Image.new("RGB", (N, N), "#adc3d7")
        d = ImageDraw.Draw(im)
        # Topstitched button stand and breast pocket on the front panel.
        d.line([(488, 50), (488, 1288)], "#b1c4d5", 2)
        d.line([(536, 50), (536, 1288)], "#b1c4d5", 2)
        for y in range(344, 1280, 182):
            d.ellipse((505, y, 520, y + 18), fill="#9eafc1")
            d.ellipse((505, y, 519, y + 14), fill="#e1edf5")
        pocket = [(599, 216), (763, 220), (766, 408), (694, 438), (608, 410)]
        d.polygon([(x + 3, y + 6) for x, y in pocket], fill="#99afc4")
        d.polygon(pocket, fill="#afc5d9", outline="#a4b8c9", width=2)
        d.line([(600, 245), (763, 249)], "#99aebf", 3)
        d.line([(600, 241), (763, 245)], "#dfedf5", 2)
        # A dark pen clipped through the pocket welt.
        d.rounded_rectangle((625, 187, 642, 216), 5, fill="#202633")
        d.rounded_rectangle((631, 202, 637, 264), 3, fill="#746141")
        d.line([(632, 205), (632, 260)], "#ecd9a2", 2)
        patch = Image.new("RGBA", (220, 240))
        crest(patch, 110, 120, "#fcf7ee", "#263665", "#788fbd")
        patch = patch.resize((82, 90), Image.Resampling.LANCZOS)
        im.paste(patch, (655, 284), patch)
        d.rectangle((0, 1840, 1380, 1990), "#bcd0de")
        d.line([(0, 1930), (1360, 1930)], "#adbecd", 2)
    else:
        im = Image.new("RGB", (N, N), "#716955")
        d = ImageDraw.Draw(im)
        for x in (512, 1536):
            d.line([(x, 100), (x, 1990)], "#716858", 3)
        d.rectangle((0, 0, N, 184), "#392e29")
        for y in (116, 178):
            d.line([(0, y), (N, y)], "#625140", 3)
        for x in range(90, N, 256):
            d.rectangle((x, 84, x + 35, 194), "#7c7363", outline="#5e564a", width=2)
        for x in (20, 1004, 1044, 2028):
            d.rectangle((x-24, 112, x+24, 179), outline="#c1b294", width=8)
    im.save(PUBLIC / ("kit_classic_" + ("shirt" if shirt else "trousers") + ".webp"), quality=96)


def paint(code, shirt):
    if code == "classic":
        return classic(shirt)
    palette = dict(
        ind=("#1657bf", "#092d82", "#ff782a", "#ffc16c", "#53b6ff"),
        pak=("#006344", "#003a31", "#75bd55", "#deee84", "#2fa884"),
        aus=("#ffce22", "#da810d", "#00513e", "#ffe483", "#11604b"),
        eng=("#e03143", "#96102e", "#192d56", "#eeeeff", "#81cdff"),
        sa=("#009681", "#005052", "#ffc729", "#ffed99", "#49dfb2"),
        nz=("#252935", "#080911", "#aebac7", "#f5f7fc", "#798597"),
        ump=("#dc1c80", "#b81468", "#c4176f", "#e8509b", "#ea5a9f"),
        **{side: spec[2:7] for side, spec in SIDES.items()},
    )
    weave = WEAVE.get(code, code)
    main, dark, flash, trim, light = palette[code]
    if code == "eng" and not shirt:
        main, dark, flash = "#233557", "#0c142d", "#e03143"
    if code == "sa" and not shirt:
        main, dark = "#07554c", "#033232"
    if code == "ump" and not shirt:
        main, dark, flash, trim, light = ("#1d1e24", "#121318", "#24262d", "#33363e", "#3a3c45")
    N = 4096 if shirt else 2048
    data = np.empty((N, N, 3), "B")
    u = np.arange(N, dtype="f")[None, :] / N
    a = abs(u % 0.5 - 0.25)
    for j in range(0, N, 128):
        v = np.arange(j, j + 128, dtype="f")[:, None] / N
        out = data[j : j + 128]
        if shirt:
            # Tone-on-tone chevrons with a staggered broken diagonal screen.
            y = v - 0.46 * a
            line = (y * 37) % 1
            ticks = ((a * 39 + v * 8) % 1 > 0.29) & (line > 0.68)
            shade = 0.1 + 0.34 * v + 0.12 * fade((a - 0.14) / 0.1)
            if weave == "aus":
                shade += 0.12 * ticks + 0.09 * np.sin(y * 72)
            if weave == "nz":
                shade += 0.24 * (line < 0.55) * np.cos(a * 24)
            if weave == "eng":
                shade += 0.16 * ((a * 52) % 1 < 0.4)
            if weave == "sa":
                shade += 0.2 * ((line < 0.5) ^ ((v + a * 0.46) * 37 % 1 < 0.5))
            if weave == "ind":
                shade += 0.09 * ticks + 0.045 * np.cos(y * 54) + 0.042 * (line < 0.5)
            if weave == "pak":
                shade += 0.17 * (((a * 28 + v * 12) % 1) > 0.57) * (
                    0.55 + 0.45 * np.cos(y * 78)
                ) + 0.06 * np.cos(y * 90)
            if weave == "pin":
                shade += 0.24 * ((a * 72) % 1 < 0.2) + 0.05 * np.cos(y * 40)
            if weave == "band":
                shade += 0.15 * ((y * 11) % 1 < 0.5) + 0.08 * ticks
            if weave == "diamond":
                p, q = (a * 44 + v * 22) % 1, (a * 44 - v * 22) % 1
                shade += 0.2 * (abs(p - 0.5) + abs(q - 0.5) < 0.42) + 0.04 * np.cos(y * 60)
            out[:] = mix(rgb(main), rgb(dark), shade[:, :, None])
            # Mesh side inserts, narrow high-visibility binding.
            flank = 0.221 - 0.012 * fade((v - 0.235) / 0.32) + 0.006 * np.sin(10 * v)
            inside = (a > flank) & (v > 0.228)
            out[inside] = rgb(dark)
            out[(abs(a - flank) < 0.0015) & (v > 0.238)] = rgb(light)
            out[(abs(a - 0.236) < 0.0011) & (v > 0.315)] = rgb(flash)
            # The armpit seam in the cutting table is the common end of both arcs.
            d = v - (0.014 + 0.251 * fade((a - 0.094) / 0.146))
            top = (a > 0.094) & (v < 0.659)
            out[top & (d < 0.001)] = rgb(flash)
            out[top & (abs(d - 0.0031) < 0.0016)] = rgb(trim)
            out[top & (abs(d + 0.011) < 0.0017)] = rgb(trim)
            out[(u >= 0) & (v > 0.659)] = rgb(main)
            d = v - (0.669 + 0.118 * (1 - np.minimum(a / 0.24, 1) ** 1.7) ** 0.73)
            out[(v > 0.659) & (d < 0)] = rgb(flash)
            out[(v > 0.659) & (abs(d - 0.001) < 0.0011)] = rgb(trim)
            out[(v > 0.659) & (abs(d + 0.008) < 0.0012)] = rgb(trim)
            out[(u >= 0) & (v > 0.863) & (v < 0.895)] = rgb(dark)
            out[(u >= 0) & (abs(v - 0.864) < 0.0013)] = rgb(flash)
            out[(u >= 0) & (abs(v - 0.88) < 0.0012)] = rgb(light)
            # Lockstitch thread on the folded hem and cuff.
            for row in [0.633, 0.865]:
                out[(abs(v - row) < 0.00032) & ((u * 402) % 1 < 0.63)] = mix(rgb(main), rgb(light), 0.31)
            # Collar welt, button stand and folded strips are on the selvedge.
            out[(u >= 0) & (v > 0.895)] = rgb(dark)
            out[(u < 0.67) & (v > 0.916) & (v < 0.94)] = rgb(main)
            out[(u < 0.67) & (abs(v - 0.941) < 0.00095)] = rgb(flash)
            out[(abs(u - 0.71) < 0.016) & (v > 0.898) & (v < 0.954)] = rgb(main)
            out[(abs(u - 0.79) < 0.024) & (v > 0.9) & (v < 0.929)] = rgb(light)
        else:
            out[:] = mix(rgb(main), rgb(dark), (0.15 + 0.24 * v + 0.14 * np.cos(a * 13))[:, :, None])
            inset = 0.021 + 0.014 * fade((0.58 - v) / 0.36)
            out[a < inset] = rgb(dark)
            out[(abs(a - inset) < 0.0019)] = rgb(light)
            out[(abs(a - 0.009) < 0.0024) & (v < 0.51)] = rgb(flash)
            out[(a < 0.015) & (v > 0.12) & (v < 0.27) & ((v * 132 + u * 19) % 1 < 0.42)] = rgb(main)
            out[(u >= 0) & (v < 0.053)] = rgb(dark)
            out[(abs(v - 0.97) < 0.00055) & ((u * 182) % 1 < 0.62)] = mix(rgb(main), rgb(light), 0.26)
    image = Image.fromarray(data)
    if shirt:
        chest_art(image, code, dark, flash)
        for x in [1024, 3072]:
            if code == "ump":
                text(image, "EDEN", (x, 3383), (241, 113), "#fffdf2", None, 8)
            else:
                badge = mark(SPONSOR.get(code, code), "#fffdf2" if code not in PALE else light, main if code in SIDES else flash)
                image.paste(badge, (x - 128, 3265), badge)
        d = ImageDraw.Draw(image)
        # Woven back-neck tab and jacquard size label.
        d.polygon([(3020, 125), (3124, 125), (3124, 165), (3072, 190), (3020, 165)], fill=flash)
        d.polygon([(3041, 133), (3103, 133), (3103, 152), (3072, 167), (3041, 152)], fill=dark)
        d.rectangle((375, 2462, 555, 2543), fill=dark, outline=light, width=4)
        text(image, "E / 20", (465, 2502), (120, 45), trim)
    path = PUBLIC / ("kit_" + code + ("_shirt.webp" if shirt else "_trousers.webp"))
    staging = OUT / (path.stem + ".partial.webp")
    image.save(staging, quality=95, method=5)
    assert staging.stat().st_size < 1200000
    staging.replace(path)
    print(path.name, path.stat().st_size, flush=True)
    assert path.stat().st_size < 1200000


if __name__ == "__main__":
    boards()
    for team in sys.argv[1:] or [*NATIONS, "ump", "classic"]:
        for shirt in [True, False]:
            paint(team, shirt)
