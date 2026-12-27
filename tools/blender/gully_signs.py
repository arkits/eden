"""Shop fascias and the two team shelters for env_gully.py (system Python, Pillow)."""

from shutil import copyfile

from PIL import Image, ImageDraw, ImageFont
from env_sources import cache

shops = [
    ("GULLY SPORTS", "गली स्पोर्ट्स", "145652", "ffe580"),
    ("IRANI CAFÉ", "इरानी कैफ़े", "992c26", "ffedbf"),
    ("KIRAN STORES", "किरण स्टोअर्स", "184578", "ffffff"),
    ("BOMBAY PRESS", "बॉम्बे प्रेस", "ead6a9", "411f22"),
    ("CHAI CORNER", "चहा कट्टा", "ffbf3a", "762811"),
    ("MALIK TYRES", "मलिक टायर्स", "252934", "ffd72e"),
    ("SAGAR BAKERY", "सागर बेकरी", "9b304f", "fff4d4"),
    ("NAVI RADIO", "नवी रेडिओ", "246ca0", "fff4da"),
    ("PAPER HOUSE", "पेपर हाऊस", "f3e7bf", "294365"),
    ("FINE TAILORS", "फाइन टेलर्स", "245d56", "f8ece0"),
    ("VASANT DAIRY", "वसंत डेअरी", "e7efeb", "2b4d83"),
    ("RANI SWEETS", "राणी स्वीट्स", "a33228", "ffd360"),
    ("SUNRISE", "सनराइज", "e57524", "fffbd4"),
    ("AZAD MEDICAL", "आझाद मेडिकल", "167d62", "ffffff"),
    ("RAJU ELECTRIC", "राजू इलेक्ट्रिक", "393d68", "ffce39"),
    ("CITY KITES", "सिटी काइट्स", "a33822", "fff8dd"),
]
atlas = Image.new("RGB", (2048, 1024), "#203939")
pen = ImageDraw.Draw(atlas)
english = ImageFont.truetype("DejaVuSans-Bold.ttf", 49)
local = ImageFont.truetype("NotoSansDevanagari-Bold.ttf", 45)
for i, (title, subtitle, bg, ink) in enumerate(shops):
    x, y = i % 4 * 512, (i // 4 + (4 if i >= 8 else 0)) * 128
    pen.rectangle((x, y, x + 511, y + 127), "#" + bg)
    pen.rectangle((x + 10, y + 9, x + 501, y + 118), outline="#" + ink, width=3)
    pen.text((x + 256, y + 44), title, "#" + ink, english, anchor="mm")
    pen.text((x + 256, y + 92), subtitle, "#" + ink, local, anchor="mm")
for i, title in enumerate(("HOME", "AWAY")):
    pen.text((1280 + 512 * i, 448), title, "white", english, anchor="mm")
for i, title in enumerate(("GULLY", "REGAL")):
    x = 512 + 1024 * i
    pen.rectangle((x - 512, 512, x + 511, 767), "#852221", outline="#f3b642", width=16)
    pen.text(
        (x, 630), "  ".join(title), "#ffefa3", ImageFont.truetype("DejaVuSans-Bold.ttf", 158), anchor="mm"
    )
atlas.save(cache / "gully_signs.jpg", quality=95, subsampling=0)

# Weathered limewash over the same concrete as the stands. Keep the pores and
# the finish, but leave room for the different paint colours on each building.

source = Image.open(cache / "concrete_layers_02.jpg").convert("L")
plaster = source.point(lambda l: min(249, 158 + 0.57 * l))
plaster.convert("RGB").save(cache / "gully_plaster.jpg", quality=94)
for suffix in ("_n.jpg", "_mr.jpg"):
    copyfile(cache / ("concrete_layers_02" + suffix), cache / ("gully_plaster" + suffix))
