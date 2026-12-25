import numpy as np
from PIL import Image, ImageDraw


def atlas(skin, uv):
    """MakeHuman seam-preserving atlas. Paint grooming in skin UV pixels."""
    image = Image.new("RGB", (4096, 4096))
    image.paste(skin)
    maps = []
    for i in range(6):
        rng = np.random.default_rng(100 + i)
        x0, y0 = [(2048, 0), (2816, 0), (0, 2048), (768, 2048), (1536, 2048), (2304, 2048)][i]
        tile = skin.crop((1280, 0, 2048, 2048))
        pix = np.array(tile, dtype="f")
        yy = np.arange(1280, 2048, dtype="f")[None, :]
        xx = np.abs(1058 - np.arange(2048, dtype="f")[:, None])
        sat = lambda x: np.clip(x, 0, 1)
        noise = rng.normal(0, 1, pix.shape[:2]).astype("f")
        # Tapered brow, upper lash line, sideburn, temple fade, moustache and cheek line.
        u = (xx - 23) / 112
        browline = 1677 - 10 * np.sin(u * 3.8) + [2, 7, 1, 0, -3, 4][i] + u * 7
        brow = (
            sat((1.07 - u) * 9) * sat(u * 8) * sat((7.4 - 3.8 * u - abs(yy - browline) + noise * 1.5) * 0.72)
        )
        lash = sat((31 - abs(xx - 72)) / 8) * sat((3 - abs(yy - 1712 - 0.009 * (xx - 72) ** 2)) * 0.73)
        hairline = (
            [1597, 1579, 1598, 1566, 1574, 1594][i]
            - abs(np.sin(xx * 0.029 + i)) ** 2 * 10
            + sat((xx - 86) / 65) * 54
        )
        fade = sat((hairline - yy + noise * 2) / 11)
        fade = np.maximum(
            fade,
            sat((xx - 139 + noise * 4) / 33)
            * sat(([1825, 1756, 1774, 1801, 1753, 1760][i] - yy + noise * 9) / 49)
            * sat((217 - xx) / 19),
        )
        fade = np.maximum(fade, sat((xx - 323) / 32) * sat((1840 - yy) / 52))
        stash = (
            sat((yy - 1811 - xx * 0.21 + noise * 3) / 12)
            * sat((1839 + xx**2 * 0.005 - yy + noise * 3) / 9)
            * sat((90 - xx + noise * 7) / 30)
        )
        stash *= 0.75 + 0.25 * sat(xx / 11)
        jawline = [1871, 1890, 1917, 1852, 1913, 1870][i] - sat((xx - 51) / 134) * [99, 92, 105, 76, 98, 119][
            i
        ]
        chin = (
            sat((yy - jawline + noise * 11) / 39) * sat((232 - xx + noise * 4) / 46) * sat((2021 - yy) / 26)
        )
        chin *= sat((xx - 48 + noise * 5) / 23) + sat((yy - 1877 + noise * 5) / 23) * (
            1 - sat((xx - 48 + noise * 5) / 23)
        )
        chin = np.maximum(
            chin, sat((yy - 1876 + noise * 4) / 16) * sat((44 - xx + noise * 3) / 28) * sat((1963 - yy) / 11)
        )
        beard = chin * [0.94, 0.23, 0.55, 0.87, 0.15, 0.76][i]
        if i == 5:
            beard *= sat((127 - xx + noise * 7) / 44)
        mask = np.maximum.reduce(
            [brow, lash * 0.69, fade * 0.985, stash * [0.92, 0.10, 0.77, 0.81, 0.04, 0.79][i], beard]
        )
        blush = np.exp(-(((xx - 126) / 67) ** 2) - ((yy - 1782) / 44) ** 2)
        pix += blush[:, :, None] * [10, -6, -4]
        mottling = rng.normal(128, 9, (312, 134)).clip(0, 255).astype("uint8")
        detail = (
            np.asarray(Image.fromarray(mottling).resize(tile.size, Image.Resampling.BICUBIC), dtype="f") - 128
        )
        pix += detail[:, :, None] * [0.31, 0.28, 0.24]
        undereye = np.exp(-(((xx - 72) / 39) ** 2) - ((yy - 1741) / 14) ** 2)
        cheek = np.exp(-(((xx - 144) / 47) ** 2) - ((yy - 1814) / 25) ** 2)
        pix -= undereye[:, :, None] * [12, 13, 10] + cheek[:, :, None] * [8, 11, 9]
        pix = pix * (1 - mask[:, :, None]) + np.array([36, 28, 27]) * mask[:, :, None]
        pix += noise[:, :, None] * (1.6 + mask[:, :, None] * 11)
        # Short individual hairs across each boundary.
        tile = Image.fromarray(np.uint8(np.clip(pix, 0, 255)))
        draw = ImageDraw.Draw(tile, "RGBA")
        for k in range(4200):
            x = int(rng.uniform(785, 1329))
            y = int(rng.uniform(302, 721))
            if mask[x, y] < 0.35:
                continue
            dy = int(rng.uniform(3, 11))
            direction = (1 if x > 1058 else -1) * int(rng.uniform(3, 8))
            draw.line([(y, x), (y + dy, x + direction)], fill=(18, 16, 16, int(rng.uniform(42, 138))))
        image.paste(tile, (x0, y0))
        tex = uv.copy() * 0.5
        sel = uv[:, 0] >= 0.625
        tex[sel, 0] += (x0 - 1280) / 4096
        tex[sel, 1] -= y0 / 4096
        tex[:, 1] += 0.5
        maps.append(tex)
    return image, maps


def strands():
    rng = np.random.default_rng(16)
    y, x = np.mgrid[:512, :1024].astype("f")
    tx = x + 7 * np.sin(y * 0.045 + x * 0.016) + 13 * np.sin(x * 0.037 + y * 0.023)
    fiber = np.sin(tx * 2.41) + 0.51 * np.sin(tx * 3.59 + np.cos(y * 0.016))
    curl = 4 * np.sin(tx * 0.2 + np.sin(y * 0.05)) + rng.normal(0, 2, x.shape)
    height = fiber * 0.42 + curl * 0.032
    rgb = np.clip(np.array([36, 31, 30]) + (curl + fiber * 8)[:, :, None], 5, 65)
    dy, dx = np.gradient(height)
    n = np.stack((-dx, dy, np.ones_like(dx)), axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return Image.fromarray(np.uint8(rgb)), Image.fromarray(np.uint8(127.5 + 127.5 * n))


def dark_eyes(image):
    a = np.array(image, dtype="f")
    y, x = np.mgrid[:512, :512]
    for u, v in [(148, 363), (362, 152)]:
        radius = np.hypot(x - u, y - v)
        a[radius < 61] *= [0.43, 0.74, 0.78]
        a[(x - u + 15) ** 2 + (y - v + 22) ** 2 < 6**2] = [227, 219, 201]
    return Image.fromarray(np.uint8(a))
