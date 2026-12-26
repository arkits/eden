"""Original shirt prints and matching boundary advertising, drawn at print resolution."""

import subprocess
from math import cos, pi, sin
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

# Wordmark, ground, ink, highlight. The shirt version uses the team's own inks.
BRANDS = {
    "ind": ("VAYORA", "#193bab", "#ffffff", "#50eaff"),
    "pak": ("Limora", "#cafa43", "#06372b", "#14a859"),
    "aus": ("FLAREJET", "#eb3821", "#fffaf5", "#ffd349"),
    "eng": ("NORTHWICK", "#241452", "#ffffff", "#c9afff"),
    "sa": ("Sunveld", "#ffa728", "#231545", "#fffbe0"),
    "nz": ("RIDGELINE", "#131b27", "#f4feff", "#20dfce"),
}


def mark(code, ink, accent):
    im = Image.new("RGBA", (256, 256))
    d = ImageDraw.Draw(im)
    if code == "ind":
        # Wing cut from three folded pennants.
        d.polygon([(0, 56), (114, 88), (146, 130), (63, 119)], fill=accent)
        d.polygon([(60, 137), (139, 147), (253, 16), (172, 205), (120, 236)], fill=ink)
    elif code == "pak":
        # A cut lime with three segments and a leaf.
        d.ellipse((8, 49, 216, 248), fill=ink)
        for angle in [15, 135, 255]:
            d.pieslice((39, 78, 185, 218), angle, angle + 106, fill=accent)
        d.polygon([(163, 54), (195, 13), (254, 4), (224, 54), (196, 67)], fill=ink)
    elif code == "aus":
        d.polygon([(2, 111), (251, 21), (155, 226), (128, 141), (198, 76), (98, 131)], fill=ink)
        for i in (0, 1):
            d.polygon([(5 + i * 42, 239), (60 + i * 42, 153), (90 + i * 32, 156)], fill=accent)
    elif code == "eng":
        for i in range(4):
            a = i * pi / 2
            d.polygon(
                [
                    (128 + x * cos(a) - y * sin(a), 128 + x * sin(a) + y * cos(a))
                    for x, y in [(0, -124), (39, -40), (0, -9), (-32, -44)]
                ],
                fill=accent if i == 0 else ink,
            )
    elif code == "sa":
        d.pieslice((24, 15, 232, 221), 180, 360, fill=accent)
        for j in range(3):
            y = 140 + j * 37
            d.polygon(
                [(6 + j * 19, y), (250 - j * 19, y), (211 - j * 19, y + 24), (44 + j * 19, y + 24)], fill=ink
            )
    else:
        d.polygon([(1, 215), (109, 19), (159, 110), (131, 155), (108, 113), (54, 215)], fill=ink)
        d.polygon([(91, 215), (182, 69), (255, 215)], fill=accent)
    return im


# Only the artwork ships. The source fonts live in the local asset cache.
FONTS = {
    "ind": ("orbitron", 900, "normal"),
    "pak": ("pacifico", 400, "normal"),
    "aus": ("archivo-black", 400, "normal"),
    "eng": ("cinzel", 900, "normal"),
    "sa": ("fraunces", 900, "italic"),
    "nz": ("chakra-petch", 700, "italic"),
    "sky": ("permanent-marker", 400, "normal"),
    "peak": ("alfa-slab-one", 400, "normal"),
}


def lettering(label, code, ink, width, height):
    family, weight, style = FONTS[code]
    root = Path("tools/.cache/lettering")
    path = root / "node_modules/@fontsource" / family / "files" / f"{family}-latin-{weight}-{style}.woff2"
    if not path.exists():
        subprocess.run(
            [
                "npm",
                "install",
                "--prefix",
                str(root),
                "--ignore-scripts",
                "--no-audit",
                "--no-fund",
                *[f"@fontsource/{name}@6.0.0" for name, _, _ in FONTS.values()],
            ],
            check=True,
        )
    font = ImageFont.truetype(path, 300)
    layer = Image.new("RGBA", (round(font.getlength(label)) + 300, 680))
    ImageDraw.Draw(layer).text((90, 40), label, fill=ink, font=font)
    if code == "aus":
        layer = layer.transform(layer.size, Image.Transform.AFFINE, (1, 0.26, -134, 0, 1, 0))
    return layer.crop(layer.getbbox()).resize((width, height), Image.Resampling.LANCZOS)


def lockup(code, ink, accent, width):
    height = {"pak": 252, "sa": 215, "eng": 161, "ind": 155}.get(code, 180)
    word = lettering(BRANDS[code][0], code, ink, width - 284, height)
    out = Image.new("RGBA", (width, 256))
    out.alpha_composite(mark(code, ink, accent))
    out.alpha_composite(word, (284, (256 - height) // 2))
    return out


def boards():
    # Ten panels in a strip: six brands, two spot adverts with campaign copy, and two brands on white.
    codes = ["ind", "pak", "eng", "sa", "nz", "aus", "sky", "peak"]
    strip = Image.new("RGB", (5120, 128))
    for i, (code, colour) in enumerate([("ind", "#1a3fb8"), ("aus", "#d92c17")], len(codes)):
        panel = Image.new("RGB", (1536, 384), "#f6f7f5")
        logo = lockup(code, colour, BRANDS[code][3 if code == "aus" else 1], 1180)
        panel.paste(logo, (178, 64), logo)
        ImageDraw.Draw(panel).rectangle((0, 352, 1536, 384), fill=colour)
        strip.paste(panel.resize((512, 128), Image.Resampling.LANCZOS), (512 * i, 0))
    for i, code in enumerate(codes):
        brand = {"sky": "ind", "peak": "nz"}.get(code, code)
        _, bg, ink, accent = BRANDS[brand]
        panel = Image.new("RGB", (1536, 384), bg)
        d = ImageDraw.Draw(panel)
        if code == "ind":
            for y in (25, 330):
                d.polygon([(0, y), (680, y + 14), (0, y + 33)], fill=accent)
        elif code == "pak":
            for x, y, r in [(64, 80, 23), (35, 178, 12), (1344, 301, 21), (1466, 228, 43), (1423, 56, 32)]:
                d.ellipse((x - r, y - r, x + r, y + r), outline=accent, width=10)
        elif code == "eng":
            for y in (34, 350):
                d.line((61, y, 1475, y), fill=accent, width=6)
                d.polygon([(735, y), (768, y - 22), (801, y), (768, y + 22)], fill=accent)
        elif code == "sa":
            for x, y in [(0, 340), (1536, 40)]:
                for r in (78, 116, 152):
                    d.ellipse((x - r, y - r, x + r, y + r), outline=accent, width=17)
        elif code == "nz":
            for x in (-150, 1190):
                d.polygon([(x, 384), (x + 224, 42), (x + 412, 384)], fill="#224356")
                d.polygon([(x + 138, 384), (x + 310, 155), (x + 471, 384)], fill="#326978")
        elif code == "aus":
            for x in (0, 1480):
                for a in (x, x + 64):
                    d.polygon([(a, 0), (a + 46, 0), (a - 94, 384), (a - 140, 384)], fill=accent)
        if i < 6:
            width = {"ind": 1180, "eng": 1310, "pak": 985}.get(code, 1128)
            logo = lockup(code, ink, accent, width)
            panel.paste(logo, ((1536 - width) // 2, 64), logo)
        else:
            panel.paste(accent, (0, 0, 1536, 384))
            icon = mark(brand, bg, ink)
            panel.paste(icon, (78, 64), icon)
            word = lettering("OWN THE SKY" if i == 6 else "Find your peak", code, bg, 1040, 200)
            panel.paste(word, (386, 92), word)
        strip.paste(panel.resize((512, 128), Image.Resampling.LANCZOS), (512 * i, 0))
    strip.save(Path("public/models/props/boards.webp"), lossless=True, method=6)


if __name__ == "__main__":
    boards()
