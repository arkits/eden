"""Doubled hand towel tucked under the back of the shirt."""

from geometry import Surface, V, path, sin, tau, smooth


def towel(model, lod):
    def weights(p, _u, _t):
        # The top stays under the hem. Let the free end swing with the
        # cloth spring and follow the thigh when the leg drives back.
        # Use bind height so piping and woven bands bend with the panel.
        leg = 0.83 * smooth(939, 781, p.y)
        flutter = 0.18 * (1 - leg) + 0.11 * smooth(960, 800, p.y)
        return {"hips": 1 - leg - flutter, "hem_B": flutter, "thigh_L": leg}

    m = Surface(model, "Towel", "Headwear", lod, weights)
    cols, rows = m.n(16, 10, 6), m.n(14, 8, 4)

    def cloth(u, t):
        x = 80 + (u - 0.5) * (82 + 35 * smooth(0, 0.7, t)) + 12 * t
        y = 1007 - t * (212 - 11 * u + 4 * sin(tau * u))
        fold = 4.6 * sin(2.3 * tau * u + 2 * t) + 2.8 * sin(tau * (4 * u - t))
        z = -131 + 0.0012 * x*x + 12 * t + 38 * (1 - smooth(0, 0.18, t))
        return V((x, y, z + fold))

    for mat, start, end, count in [
        ("white", 0, 0.84, rows),
        ("team", 0.84, 0.875, 1),
        ("white", 0.875, 0.905, 1),
        ("team", 0.905, 0.922, 1),
        ("white", 0.922, 1, 1),
    ]:
        m.patch(mat, cols, count, lambda u, t: cloth(u, start + t * (end - start)))
    m.tube("white", path(lambda u: cloth(u, 1), cols), 2.6, m.n(6, 4, 0))
    for end in (0, 1):
        m.tube("white", path(lambda t: cloth(end, t), rows), 2.1, m.n(5, 3, 0))
