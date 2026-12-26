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
        white = "#fffbee" if code != "aus" else ink
        logo = lockup(code, white, flash, 1170).resize((912, 184), Image.Resampling.LANCZOS)
        canvas.alpha_composite(logo, (568, 625))
        text(
            canvas,
            word,
            (1024, 1050),
            (1175 if code == "ind" else 1380, 301),
            ink,
            "#ffda56" if code == "aus" else dark,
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


def paint(code, shirt):
    palette = dict(
        ind=("#1657bf", "#092d82", "#ff782a", "#ffc16c", "#53b6ff"),
        pak=("#006344", "#003a31", "#75bd55", "#deee84", "#2fa884"),
        aus=("#ffce22", "#da810d", "#00513e", "#ffe483", "#11604b"),
        eng=("#e03143", "#96102e", "#192d56", "#eeeeff", "#81cdff"),
        sa=("#009681", "#005052", "#ffc729", "#ffed99", "#49dfb2"),
        nz=("#252935", "#080911", "#aebac7", "#f5f7fc", "#798597"),
        ump=("#93263e", "#56192d", "#202539", "#c9d0d7", "#b85463"),
    )
    main, dark, flash, trim, light = palette[code]
    if code == "eng" and not shirt:
        main, dark, flash = "#233557", "#0c142d", "#e03143"
    if code == "sa" and not shirt:
        main, dark = "#07554c", "#033232"
    if code == "ump" and not shirt:
        main, dark, flash, trim, light = ("#30313a", "#1f222b", "#373a43", "#464c56", "#50515c")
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
            if code == "aus":
                shade += 0.12 * ticks + 0.09 * np.sin(y * 72)
            if code == "nz":
                shade += 0.24 * (line < 0.55) * np.cos(a * 24)
            if code == "eng":
                shade += 0.16 * ((a * 52) % 1 < 0.4)
            if code == "sa":
                shade += 0.2 * ((line < 0.5) ^ ((v + a * 0.46) * 37 % 1 < 0.5))
            if code == "ind":
                shade += 0.09 * ticks + 0.045 * np.cos(y * 54) + 0.042 * (line < 0.5)
            if code == "pak":
                shade += 0.17 * (((a * 28 + v * 12) % 1) > 0.57) * (
                    0.55 + 0.45 * np.cos(y * 78)
                ) + 0.06 * np.cos(y * 90)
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
                badge = mark(code, "#fffdf2" if code != "aus" else light, flash)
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
    for team in sys.argv[1:] or [*NATIONS, "ump"]:
        for shirt in [True, False]:
            paint(team, shirt)
