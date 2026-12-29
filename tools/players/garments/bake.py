"""Bake drape residuals in the game tangent frames, plus cloth and skin microsurface."""

import os, sys, ctypes as ct

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
from geometry import *
from PIL import Image, ImageFilter

lib = ct.CDLL(str(OUT / "bake.so"))


def ptr(a):
    assert a.flags.c_contiguous
    return ct.c_void_p(a.ctypes.data)


def raster(size, uv, tri, values, margin=15):
    uv, tri, values = [np.ascontiguousarray(a, dtype=k) for a, k in zip([uv, tri, values], ["f", "i", "f"])]
    img = np.zeros((size, size, values.shape[1]), "f")
    lib.chart(size, len(tri), values.shape[1], margin, ptr(uv), ptr(tri), ptr(values), ptr(img))
    return img


def visibility(p, n, tri, reach):
    p, n, tri = [np.ascontiguousarray(a, dtype=k) for a, k in zip([p, n, tri], ["f", "f", "i"])]
    out = np.empty(len(p), "f")
    lib.visibility(len(p), len(tri), ptr(p), ptr(n), ptr(tri), ptr(out), ct.c_float(reach))
    return out


def save(name, image, quality=90):
    path = (OUT if name in ("arms", "arms_normal") or name.endswith("orm") else PUBLIC) / (name + ".webp")
    staging = OUT / (name + ".partial.webp")
    Image.fromarray(image).save(staging, quality=quality, method=4)
    staging.replace(path)
    print(path.name, path.stat().st_size, flush=True)


def upsample(pat, high, attr, n):
    big = np.empty((len(high.p), attr.shape[1]))
    for name, ids in pat.panels.items():
        h, w = high.panels[name].shape
        y, x = np.mgrid[:h, :w] / n
        i, j = np.minimum(x.astype(int), ids.shape[1] - 2), np.minimum(y.astype(int), ids.shape[0] - 2)
        a, b = (x - i)[..., None], (y - j)[..., None]
        v = attr[ids]
        big[high.panels[name]] = mix(mix(v[j, i], v[j, i + 1], a), mix(v[j + 1, i], v[j + 1, i + 1], a), b)
    return big


def creases(p, mode):
    # Fine, short tension ridges below the action solver's grid spacing.
    # Evaluate in material space so the origin never slides over a seam.
    x, y, z = p.T
    s, u = np.sign(x), abs(x)

    def ridge(distance, width):
        t = distance / width
        return np.exp(-t**2) - 0.46 * np.exp(-((t - 1.26) / 0.83)**2)

    def bell(d, width):
        return np.exp(-(d / width)**2)

    if mode == "raise":
        a = u - 0.176 - (y - 1.31) * (0.29 + 0.062 * s)
        h = 0.0035 * ridge(a + 0.38 * (y - 1.33)**2, 0.008) * bell(y - 1.202, 0.155)
        h += 0.0028 * ridge(a + 0.025 - 0.17 * (y - 1.29), 0.007) * bell(y - 1.24, 0.092)
        d = (u - 0.204) * 0.661 - (y - 1.438) * 0.75
        h += 0.0032 * ridge(d - 0.058 + 0.46 * z + 0.006 * s, 0.007) * bell(u - 0.254, 0.045)
        return h * fade((y - 1.02) / 0.075)
    if mode == "twist":
        front = 2 * fade((z + 0.029) / 0.103) - 1
        line = y - 1.132 + 0.55 * x * front + 0.012 * np.sin(18 * x)
        h = 0.0037 * ridge(line, 0.009) * bell(x + front * 0.033, 0.14)
        h += 0.0029 * ridge(line + 0.048 + 0.29 * x * front, 0.007) * bell(x - 0.03, 0.111)
        h += 0.0022 * ridge(line - 0.072 - 0.18 * x * front, 0.007) * bell(x + 0.064, 0.091)
        return h * fade((y - 1.0) / 0.046) * fade((1.373 - y) / 0.06)
    # The bent knee is taut over the patella. Compression stacks on the
    # reverse, with a short fold turning round each side of the knee.
    a = np.arctan2(u - 0.149, z - 0.019)
    outer = np.sin(a)
    back = (1 - np.cos(a)) * 0.5
    h = 0.0041 * ridge(y - 0.503 + 0.041 * outer - 0.007 * s, 0.008) * back
    h += 0.0048 * ridge(y - 0.557 - 0.032 * outer - 0.011 * s, 0.009) * back
    h += 0.0034 * ridge(y - 0.595 + 0.035 * outer + 0.016 * s, 0.008) * back**0.7
    b = y - 0.857 - 0.24 * u + 0.016 * s
    h += 0.0033 * ridge(b + 0.017 * np.sin(20 * x), 0.009) * bell(u - 0.11, 0.08)
    h += 0.0023 * ridge(b + 0.064 - 0.44 * u, 0.007) * bell(u - 0.064, 0.047)
    return h


def residual(kind, mode, res):
    pat, p, hi, q = settle(kind, res)
    f = triangulate(pat.f)
    # Compare both action and rest against the actual packed base grid,
    # including the last clearance adjustment and its four skin weights.
    def stream(name, n):
        return np.fromfile(OUT / (kind.capitalize() + "." + name), "<f4").reshape(-1, n)[:len(pat.p)]

    p = stream("POSITION", 3).astype(float)
    if mode != "rest":
        # A limb that bends keeps most of the folds it had.
        detail = creases(q, mode) + 0.75 * crease(kind, q)
        q = np.load(OUT / f"{kind}_{res}_{mode}.npy").astype(float)
        q = smooth(q, hi.wf, 4, 0.46, True)
        q += normals(q, triangulate(hi.wf)) * detail[:, None]
        weights = stream("JOINTS_0", 4).astype(int), stream("WEIGHTS_0", 4)
        p = deform(p, weights, pose(mode))
    n = surface(p, f)
    tangent = frame(p, pat.uv, f, n)
    T = unit(upsample(pat, hi, tangent[:, :3], res))
    N = unit(upsample(pat, hi, n, res))
    sign = upsample(pat, hi, tangent[:, 3:], res)
    B = unit(np.cross(N, T)) * np.sign(sign)
    triangles = triangulate(hi.wf)
    hn = normals(q, triangles)
    ao = visibility(q, hn, triangles, 0.068) if mode == "rest" else np.ones(len(q))
    hn = hn[hi.rev]
    # Tangent bits are for V-down glTF, while normal maps are OpenGL +Y.
    x = (hn * T).sum(1)
    y = -(hn * B).sum(1)
    z = (hn * N).sum(1)
    slope = np.column_stack([x, y]) / np.maximum(z[:, None], 0.62)
    slope = 1.04 * np.tanh(slope / 0.95)
    if mode != "rest":
        # Limit solver-only kinks where a bent limb touches itself.
        slope *= 0.85 * fade((z[:, None] + 0.13) / 0.67)
    return hi.uv, triangulate(hi.f), np.column_stack([slope, ao[hi.rev]])


def seam(u, v, shirt):
    # Signed distance from the topstitch rows, in UV units.
    a = abs((u % 0.5) - 0.25)
    if shirt:
        yoke = 0.014 + 0.251 * fade((a - 0.094) / 0.146)
        raglan = (v - yoke) * 0.49
        sleeve = 0.669 + 0.118 * (1 - np.minimum(a / 0.24, 1) ** 1.7) ** 0.73
        return np.where(
            v < 0.659,
            np.where(v > 0.58, 0.633 - v, np.where(a > 0.092, raglan, 0.15)),
            np.where(
                v < 0.895, np.where(v > 0.831, 0.865 - v, v - sleeve), np.where(v < 0.954, 0.941 - v, 0.2)
            ),
        )
    return np.where(v > 0.945, 0.97 - v, np.where(v < 0.066, 0.055 - v, a - 0.016))


def norm_rgb(x, y):
    m = 127.48 / np.sqrt(1 + x * x + y * y)
    return np.uint8(np.stack([127.5 + x * m, 127.5 + y * m, 127.5 + m], -1) + 0.5)


def drape(kind, mode, res):
    print("Baking", kind, mode, flush=True)
    shirt = kind == "shirt"
    size = 4096 if shirt else 2048
    data = raster(size, *residual(kind, mode, res), margin=24)
    normal = np.empty((size, size, 3), "B")
    orm = np.zeros_like(normal)
    u = np.arange(size, dtype="f")[None, :] / size
    for j in range(0, size, 128):
        sl = slice(j, j + 128)
        v = np.arange(j, j + 128, dtype="f")[:, None] / size
        X, Y = u * size, v * size
        R = data[sl]
        d = seam(u, v, shirt) * size

        # Pinking and double needles. Different cloth grain along the rib knit.
        def bump(offset, width):
            return np.exp(-(((d - offset) / width) ** 2))

        s = 1.0 if shirt else 0.65
        groove = bump(0, 3 * s)
        threads = (bump(5 * s, 1.6 * s) + bump(12 * s, 1.6 * s)) * (0.6 + 0.4 * np.cos(X * 0.66 + Y * 0.53))
        height = s * (0.54 * threads - 0.97 * groove + 0.24 * bump(-5 * s, 3 * s))
        height += s * 0.55 * bump(0, 19 * s) * np.sin(X * 0.235 + Y * 0.15)
        height += 0.043 * np.sin(X * 1.18 + np.cos(Y * 1.33) * 1.25) * np.cos(Y * 1.52)
        height += 0.021 * np.cos(X * 2.22 + Y * 0.76)
        if shirt:
            h = np.where((u > 0.68) & (u < 0.74) & (v > 0.898) & (v < 0.951), np.cos(X * 0.94) * 0.075, 0.0)
            height += h
        else:
            height += np.cos(X * 0.31) * fade((0.066 - v) / 0.018) * 1.23
        dy, dx = np.gradient(height)
        normal[sl] = norm_rgb(R[:, :, 0] - dx, R[:, :, 1] + dy)
        occ = R[:, :, 2]
        cavity = np.where(occ > 0.001, occ, 1.0)
        rough = (
            0.731 + 0.032 * np.sin(X * 0.083) * np.cos(Y * 0.048) + 0.027 * np.cos(X * 0.971 + Y * 1.153)
        )
        orm[sl, :, 0] = np.uint8(255 * sat(1 - 0.83 * (1 - cavity) - 0.108 * groove - 0.04 * threads))
        orm[sl, :, 1] = np.uint8(255 * sat(rough + 0.061 * (1 - cavity) + 0.042 * threads))
    del data
    if mode == "rest":
        save("kit_" + kind + "_normal", normal, 92 if shirt else 94)
        save("kit_" + kind + "_orm", orm, 79)
        if shirt:
            pat, p, hi, q = settle(kind, res)
            x, y, z = q[hi.rev].T
            left = fade((x + 0.082) / 0.164)
            waist = fade((1.31 - y) / 0.213)
            m = raster(1024, hi.uv, triangulate(hi.f), np.stack([left, 1 - left, waist], 1), 8)
            save("body_masks", np.uint8(sat(m) * 255), 96)
    else:
        save(kind + "_fold_" + mode, normal, 90)


def relief(size, p, uv, tri):
    """Slope of the working muscles, tendons and veins in the arm's tangent frames, for each pixel."""
    small = size // 2
    n = surface(p, tri)
    tangent = frame(p, uv, tri, n)
    left = p * [1, 1, 1]
    left[:, 0] = abs(left[:, 0])
    skin = muscle.Skin(left[p[:, 0] > 0])
    data = raster(small, uv, tri, np.column_stack([p, n, tangent[:, :3], tangent[:, 3]]), 12)
    P, N, T = data[..., :3], unit(data[..., 3:6]), unit(data[..., 6:9])
    q = P * np.array([1, 1, 1])
    q[..., 0] = abs(q[..., 0])
    height = np.zeros((small, small))
    # Only the arm itself; the hand's own tendons are in the base relief.
    on = (N**2).sum(-1) > 0.5
    on &= ((q - J["hand_L"]) @ muscle.fore < 0.0) & ((q - J["forearm_L"]) @ muscle.upper > -0.13)
    rows = np.argwhere(on)
    for i in range(0, len(rows), 60000):
        j, k = rows[i : i + 60000].T
        height[j, k] = muscle.tension(q[j, k].astype(float), skin)
    B = np.cross(N, T) * np.sign(data[..., 9:])
    Pv, Pu = np.gradient(P, axis=(0, 1))
    hv, hu = np.gradient(height)
    a, b, c, d = [(x * y).sum(-1) for x, y in [(Pu, T), (Pu, B), (Pv, T), (Pv, B)]]
    det = a * d - b * c
    safe = on & (abs(det) > 1e-9)
    det = np.where(safe, det, 1)
    slope = np.stack([(hu * d - hv * b) / det, (hv * a - hu * c) / det], -1) * safe[..., None]
    slope = 0.75 * np.tanh(slope / 0.75)
    return np.stack(
        [np.asarray(Image.fromarray(c.astype("f")).resize((size, size), Image.BICUBIC)) for c in slope.transpose(2, 0, 1)], -1
    )


def arm_texture():
    p, uv, tri, weights = arms()
    n = surface(p, tri)
    ao = visibility(p, n, tri, 0.04)
    n[:, 0] *= np.sign(p[:, 0])
    p[:, 0] = abs(p[:, 0])
    h = J["hand_L"]
    e = J["forearm_L"]
    axis = unit(h - e)
    bicep = unit(e - J["upperarm_L"])
    down = unit(J["middle_01_L"] - h)
    up = unit(np.cross(down, J["pinky_01_L"] - J["index_01_L"]))
    along = unit(np.cross(up, down))
    back = unit(up - axis * (up @ axis))
    width = unit(np.cross(back, axis))
    length = (p - e) @ axis
    upper = (p - e) @ bicep
    t = mix(upper, length, fade((upper + 0.05) / 0.09))
    d, l, r = ((p - h) @ np.stack([down, along, up]).T).T
    hand = fade((d + 0.043) / 0.068)
    wrist = fade((d + 0.027) / 0.035)
    tx = 394 + t * 2050
    angle = np.arctan2((p - e) @ width, (p - e) @ back)
    ty = 110 - 51 * np.sin(angle)
    palm = fade((-(n @ up) + 0.74) / 1.48)
    tx = mix(tx, 934 + d * 1760, hand)
    ty = mix(ty, 111 - l * 1320, hand)
    # Finger-specific landmark mapping keeps cuticles and knuckles on the
    # distal phalanges. The thumb has its own oblique axis.
    digit_vals = []
    for k, digit in enumerate(["index", "middle", "ring", "pinky", "thumb"]):
        joints = ["%s_0%d_L" % (digit, j) for j in [1, 2, 3]]
        w = sum(weights[:, I[b]] + weights[:, I[b[:-1] + "R"]] for b in joints)
        direction = unit(J[joints[2]] - J[joints[1]])
        ex = unit(np.cross(up, direction))
        if k == 4:
            ex = unit(np.cross(direction, [0.15, -1.0, -0.55]))
        ey = unit(np.cross(direction, ex))
        o = p - J[joints[2]]
        a, b, c = (o @ np.stack([direction, ex, ey]).T).T * 1000
        if k == 4:
            b -= np.median(b[w > 0.8])
            c -= np.median(c[w > 0.8])
        length = [29, 29, 29, 23, 29][k]
        tx = mix(tx, [1253, 1275, 1249, 1194, 1144][k] + (a - length) * 1.81, fade(w))
        ty = mix(ty, [158, 110, 66, 23, 212][k] - b * 1.45, fade(w))
        lateral = (b - (1.3 if k == 2 else 0)) / (6.1 if k != 3 else 5.1)
        longitudinal = (a - length + 8.7) / (8.5 if k != 3 else 7.0)
        dorsal = fade(((n @ ey) - 0.08) / 0.62)
        m = fade((weights[:, I[joints[2]]] + weights[:, I[joints[2][:-1] + "R"]] - 0.52) / 0.36) * dorsal
        digit_vals.append(
            np.stack(
                [lateral * m, longitudinal * m, m, w, ((p - J[joints[1]]) @ direction) * 1000 * w, a * w], 1
            )
        )
    total = np.sum(digit_vals, axis=0)
    size = 2048
    # Separate high frequencies from the reference illumination.
    ref = Image.open(REF / "arm.webp").convert("RGB")
    full = np.asarray(ref, dtype="f")
    blur = np.asarray(ref.filter(ImageFilter.GaussianBlur(12)), dtype="f")
    detail = full - blur
    # Reject the neutral studio background on both sides of the outline.
    # It can fall inside the sampling footprint near the base of the thumb.
    chroma = np.minimum(full[..., 0] - full[..., 2], blur[..., 0] - blur[..., 2])
    detail *= fade((chroma - 15) / 29)[..., None]
    del full, blur, chroma
    data = raster(size, uv, tri, np.column_stack([tx, ty, palm, hand, d, l, ao, total]), 12)
    color = np.zeros((size, size, 3), "B")
    orm = np.zeros_like(color)
    height = np.empty((size, size), "f")
    rng = np.random.default_rng(83213)
    for j in range(0, size, 128):
        sl = slice(j, j + 128)
        x, y, palm, hand, d, l, occ, lat, long, mask, w, joint, tip = data[sl].transpose(2, 0, 1)

        def sample(x, y):
            k = np.clip((x * (ref.width / 1650)).astype(int), 0, ref.width - 1)
            h = np.clip((y * (ref.height / 825)).astype(int), 0, ref.height - 1)
            return detail[h, k]

        high = mix(sample(x, y), sample(x, 455 - y), palm[:, :, None])
        web = np.exp(-(((l + 0.055) / 0.027) ** 2) - ((d - 0.054) / 0.031) ** 2) * hand
        palm = palm * (1 - 0.68 * web)
        high *= 1 - 0.50 * web[..., None]
        mic = high.mean(2)
        grain = rng.normal(0, 1.35, mic.shape)
        tendons = np.zeros_like(mic)
        for k in [-0.027, 0.001, 0.022, 0.041]:
            tendons += np.exp(-(((l - k * (0.24 + d * 7.4)) / 0.0026) ** 2) - ((d - 0.063) / 0.048) ** 2)
        tendons *= (1 - palm) * hand
        freckle = np.cos(l * 200 + d * 110) * np.sin(d * 300 - l * 277)
        nail = (lat**4 + long**4) / (np.maximum(mask, 0.27) ** 4)
        m = fade((mask - 0.33) / 0.55)
        nailmask = fade((1.22 - nail) * 2.8) * m
        cuticle = np.exp(-(((nail - 1.18) / 0.38) ** 2)) * m
        free = fade((long - 0.55) / 0.24) * nailmask
        crease = (
            np.sin(joint * 2.8 + l * 490) ** 4 * np.exp(-((joint / 5) ** 2))
            + np.sin(tip * 2.5) ** 4 * np.exp(-((tip / 4.2) ** 2))
        ) * fade((w - 0.62) / 0.28)
        c = np.array([151.0, 94.0, 65.0], dtype="f") + palm[:, :, None] * hand[:, :, None] * [18, 16, 15]
        c += (
            np.clip(high, -40, 34) * 0.77
            + (grain + 1.5 * freckle + 1.7 * tendons - 13 * crease - 18 * cuticle)[:, :, None]
        )
        c = mix(
            c,
            np.array([183.0, 121.0, 103.0]) + high * 0.34 + free[:, :, None] * [35, 48, 52],
            nailmask[:, :, None],
        )
        color[sl] = np.uint8(np.clip(c, 0, 255))
        height[sl] = (
            mic * 0.008 + grain * 0.024 + 1.4 * tendons + 0.71 * nailmask - 0.28 * cuticle - 0.26 * crease
        )
        orm[sl, :, 0] = np.uint8(255 * sat(0.26 + 0.74 * occ - 0.09 * cuticle - 0.06 * crease))
        orm[sl, :, 1] = np.uint8(np.clip(143 + grain * 2 - 41 * nailmask + mic * 0.47 + 10 * palm, 78, 200))
    dy, dx = np.gradient(height)
    normal = norm_rgb(-dx, dy)
    save("arms", color, 93)
    save("arms_normal", normal, 87)
    p, uv, tri, _ = arms()
    slope = relief(size, p, uv, tri)
    save("arms_flex", norm_rgb(-dx - slope[..., 0], dy + slope[..., 1]), 87)
    save("arms_orm", orm, 83)


if __name__ == "__main__":
    for item in sys.argv[2:]:
        if item == "arms":
            arm_texture()
        else:
            drape(*item.split("-"), int(sys.argv[1]))
