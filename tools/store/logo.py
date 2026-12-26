"""Draws assets/logo.svg: EDEN over CRICKET SIM, with both lines exactly as wide as each other.

python3 tools/store/logo.py        (needs fonttools)
The menu, the loading screen, the link preview, the store art and the trailer all use that file.
"""
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
FONT = "node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff"
WIDTH = 1800
GAP = 100

font = TTFont(ROOT / FONT)
glyphs = font.getGlyphSet()
chars = font.getBestCmap()


def line(text, top, spacing):
    """One line of capitals, scaled so its ink runs from 0 to WIDTH. Returns the path and its bottom edge."""
    pens = []
    x = 0
    for c in text:
        pens.append((chars[ord(c)], x))
        x += glyphs[chars[ord(c)]].width + spacing

    def draw(pen, scale=1, dx=0, dy=0):
        for name, at in pens:
            glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, at * scale + dx, dy)))
        return pen

    left, high, right, low = draw(BoundsPen(glyphs)).bounds
    k = WIDTH / (right - left)
    path = draw(SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}".removesuffix(".0")), k, -left * k, top - high * k)
    return path.getCommands(), top + (low - high) * k


name, bottom = line("EDEN", 0, -20)
kind, bottom = line("CRICKET SIM", bottom + GAP, 12)
(ROOT / "assets/logo.svg").write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {bottom:.0f}" role="img" aria-label="EDEN CRICKET SIM">\n'
    f'  <path fill="#f4f1e6" d="{name}" />\n  <path fill="#ffb42e" d="{kind}" />\n</svg>\n'
)
print(f"{WIDTH} by {bottom:.0f}")
