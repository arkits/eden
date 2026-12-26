"""How two hands swing a bat. The grip is fixed on the handle, so the whole swing is one problem: find the bat's path and
the elbows' which best follow the body's own arms, pass through the shot, and never ask a wrist for more than it has."""
import numpy as np, torch
from rigmath import *
torch.set_num_threads(3)
HANDLE = np.array([0, .094, .036])                 # where the handle crosses the palm, from the wrist
SLANT = dict(L=26.0, R=24.0)                       # the handle lies across the palm, from the heel to the first finger
ROLL = dict(L=24.0, R=14.0)                        # the V of thumb and finger: from the spine of the bat towards the outside edge
SEAT = dict(L=.070, R=.166)                        # how far down the handle each hand is
def hand_on_bat(s, slant=None):
    """The hand's frame (heel-to-finger = y, out of the palm = z) seen from the bat's (y to the toe, z out of the face)."""
    k = 1 if s == "L" else -1; a, t = np.radians(ROLL[s]), np.radians(SLANT[s] if slant is None else slant); d = np.array([-np.sin(a), 0, np.cos(a)]); ax = np.array([0, 1.0, 0])
    y = np.cos(t) * d + np.sin(t) * ax; x = -k * (np.cos(t) * ax - np.sin(t) * d); return np.stack([x, y, np.cross(x, y)], -1)
GRIP = {s: hand_on_bat(s) for s in "LR"}
def _un(v): return v / v.norm(dim=-1, keepdim=True).clamp_min(1e-9)
def _exp(w):
    a = (w * w).sum(-1, keepdim=True).add(1e-12).sqrt()[..., None]; z = torch.zeros_like(w[..., 0]); K = torch.stack([z, -w[..., 2], w[..., 1], w[..., 2], z, -w[..., 0], -w[..., 1], w[..., 0], z], -1).reshape(*w.shape[:-1], 3, 3)
    return torch.eye(3, dtype=w.dtype) + torch.sin(a) / a * K + (1 - torch.cos(a)) / (a * a) * K @ K
def over(x, lim): return torch.relu(x - lim) ** 2
def wrist(H, e, b, k):
    """Bend towards the palm, towards the little finger, and the forearm's turn from thumb-up, all in radians."""
    x, y, z = H[..., 0], H[..., 1], H[..., 2]; dot = lambda p, q: (p * q).sum(-1); ex, ey, ez = dot(e, x) * k, dot(e, y), dot(e, z)
    zz = z - dot(z, e)[..., None] * e; c = k * torch.cross(e, b, dim=-1)
    return torch.atan2(-ez, ey), torch.atan2(-ex, (ey * ey + ez * ez).add(1e-9).sqrt()), torch.atan2(-dot(zz, b), dot(zz, c))
RANGE = dict(bend=(-12, 46), ulnar=(16, 27), turn=(0, 72))  # middle and half-width, in degrees
def solve(t, fps, sh, le, el0, mid, keys, one, torso, head, legs, floor=.012, say="", resting=False, hold=1):
    """sh: shoulders {s:(n,3)}; el0: the way each elbow points; mid: between the hands; keys: rows of (frame, toe direction, face, pull); hold: how firmly the hands keep to mid."""
    D = torch.float64; tt = lambda a: torch.tensor(np.asarray(a), dtype=D); n = len(t); dt = 30 / fps
    kt = np.array([k[0] for k in keys], float)
    from scipy.interpolate import PchipInterpolator
    ca = np.clip(t, kt[0], kt[-1]); ax0 = unit(PchipInterpolator(kt, unit(np.array([k[1] for k in keys], float)), axis=0)(ca)); fz0 = PchipInterpolator(kt, np.array([k[2] for k in keys], float), axis=0)(ca)
    R0 = fr(ax0, fz0); T0 = mid - ax0 * .118
    # A key pulls hard at its own moment and hardly at all between moments.
    w_ax, w_fz = np.zeros(n), np.zeros(n)
    for k in keys:
        g = np.exp(-.5 * ((t - k[0]) / .75) ** 2); p = k[3] if len(k) > 3 else (.3, .1); w_ax = np.maximum(w_ax, g * p[0]); w_fz = np.maximum(w_fz, g * p[1])
    # Between deliveries the hands relax to opposite sides of the handle.
    # A stroke grip here crosses the wrists and pulls the top elbow up.
    grasp = GRIP
    if resting:
        grasp = {s: ry(angle) @ hand_on_bat(s, 55) for s, angle in (("L", -165), ("R", -135))}
        w_ax.fill(1.2)
        w_fz.fill(.6)
    w_ax, w_fz, R0, T0, midt, onet = map(tt, (w_ax, w_fz, R0, T0, mid, one)); shT = {s: tt(sh[s]) for s in "LR"}; elT = {s: tt(el0[s]) for s in "LR"}
    G = {s: tt(grasp[s]) for s in "LR"}; off = {s: tt(np.array([0, SEAT[s], 0]) - grasp[s] @ HANDLE) for s in "LR"}
    tC, tR = tt(torso[0]), tt(torso[1]); hd = tt(head); lg = [(tt(a), tt(b), r) for a, b, r in legs]
    reach = sum(le); S0 = torch.zeros(n, 2, dtype=D)
    def basis(gap):
        """Smooth curves through a value every `gap` frames."""
        from scipy.interpolate import BSpline
        m = max(4, int(np.ceil((t[-1] - t[0]) / gap)) + 3); kn = np.linspace(t[0], t[-1], m - 2); kn = np.concatenate([[t[0]] * 3, kn, [t[-1]] * 3]); return tt(BSpline.design_matrix(t, kn, 3).toarray())
    def pose(T, W, S, Z=None):
        S = S + S0; Z = torch.zeros(n, 2, dtype=D) if Z is None else Z
        R = R0 @ _exp(W); P = T0 + T; out = {}
        for i, s in enumerate("LR"):
            c_, s_ = torch.cos(Z[:, i]), torch.sin(Z[:, i]); o = torch.zeros_like(c_); RR = R @ torch.stack([c_, o, s_, o, o + 1, o, -s_, o, c_], -1).reshape(-1, 3, 3)  # the glove may roll a little on the rubber
            H = RR @ G[s]; w = P + (RR @ off[s]); a = shT[s]; v = w - a; L = v.norm(dim=-1, keepdim=True); u = v / L; q = L.clamp(max=reach - .002)
            x = (q * q + le[0] ** 2 - le[1] ** 2) / (2 * q); h = (le[0] ** 2 - x * x).clamp_min(1e-6).sqrt()
            m = _un(elT[s] - (elT[s] * u).sum(-1, keepdim=True) * u); m2 = torch.cross(u, m, dim=-1); th = S[:, i:i + 1]; m = m * torch.cos(th) + m2 * torch.sin(th)
            el = a + u * x + m * h; e = _un(w - el); b = _un(-m + (m * e).sum(-1, keepdim=True) * e); out[s] = (H, w, el, e, b, L[:, 0])
        return R, P, out
    d2 = lambda x: (x[2:] - 2 * x[1:-1] + x[:-2]) / dt ** 2; d3 = lambda x: (x[3:] - 3 * x[2:-1] + 3 * x[1:-2] - x[:-3]) / dt ** 3
    rad = np.radians; wide = tt(1 + 0 * t)
    def cost(T, W, S, Z):
        R, P, A = pose(T, W, S, Z); y, z = R[..., 1], R[..., 2]; c = {}; c["roll"] = (Z ** 2).sum() * 1.6 + over(Z.abs(), .3).sum() * 60 + (d2(Z) ** 2).sum() * .5 * dt
        c["key"] = (w_ax * ((y - R0[..., 1]) ** 2).sum(-1)).sum() * 9 + (w_fz * ((z - R0[..., 2]) ** 2).sum(-1)).sum() * 5
        grip = P + y * .118; c["mid"] = ((grip - midt) ** 2).sum() * 18 * hold
        pts = torch.stack([P, P + y * .84, P + y * .45 + z * .25], 1); c["smooth"] = (d3(pts) ** 2).sum() * 30 * dt + (d2(pts) ** 2).sum() * 1.2 * dt
        for i, (s, k) in enumerate((("L", 1), ("R", -1))):
            H, w, el, e, b, L = A[s]; on = wide if s == "L" else 1 - onet; bend, uln, turn = wrist(H, e, b, k)
            for q, nm in ((bend, "bend"), (uln, "ulnar"), (turn, "turn")):
                m, r = RANGE[nm]; x = q - rad(m); c["wrist"] = c.get("wrist", 0) + (on * (over(x.abs(), rad(r)) * 22 + x * x * .30)).sum(); c["wsm"] = c.get("wsm", 0) + (on[1:-1] * d2(q) ** 2).sum() * .35 * dt
            c["reach"] = c.get("reach", 0) + (on * over(L, reach - .012)).sum() * 5e3 + (on * over(.24 - L, 0)).sum() * 400
            c["elbow"] = c.get("elbow", 0) + (bent[s] * (1 - torch.cos(S[:, i] + S0[:, i]))).sum() * .3 + (d2(S[:, i] + S0[:, i]) ** 2).sum() * .5 * dt + (d2(el) ** 2).sum() * 1.0 * dt
            if resting:
                # Let each elbow hang under its own shoulder.
                c["rest_" + s] = ((el - shT[s] - tt([-.025 * k, -.24, .07])) ** 2).sum() * 85
            for p, gap in ((w, .05), (el, .03)):
                q = ((p - tC)[:, None] @ tR)[:, 0]; r = ((q[:, 0] / (.165 + gap)) ** 2 + (q[:, 2] / (.115 + gap)) ** 2).add(1e-9).sqrt(); c["body"] = c.get("body", 0) + (torch.relu(1 - r) ** 2 * (q[:, 1] < .30) * (q[:, 1] > -.55)).sum() * 60
        for f in (.0, .3, .5, .7, .85):
            p = P + y * f; c["low"] = c.get("low", 0) + over(floor - p[:, 1], 0).sum() * 4e3; c["head"] = c.get("head", 0) + over(.215 - (p - hd).norm(dim=-1), 0).sum() * 900
            q = ((p - tC)[:, None] @ tR)[:, 0]; r = ((q[:, 0] / .24) ** 2 + (q[:, 2] / .18) ** 2).add(1e-9).sqrt(); c["body"] = c["body"] + (torch.relu(1 - r) ** 2 * (q[:, 1] < .32) * (q[:, 1] > -.55)).sum() * 60
            for a, b_, r_ in lg:
                ab = b_ - a; u = (((p - a) * ab).sum(-1) / (ab * ab).sum(-1)).clamp(0, 1); c["legs"] = c.get("legs", 0) + over(r_ + .03 - (p - a - ab * u[:, None]).norm(dim=-1), 0).sum() * 500
        return c
    # How much the body's own elbow says: nothing when the arm is straight.
    bent = {}
    for s in "LR":
        with torch.no_grad(): _, _, A = pose(torch.zeros(n, 3, dtype=D), torch.zeros(n, 3, dtype=D), torch.zeros(n, 2, dtype=D)); H, w, el, e, b, L = A[s]; u = _un(w - shT[s]); q = el - shT[s]; bent[s] = ((q - (q * u).sum(-1, keepdim=True) * u).norm(dim=-1) / .12).clamp(.08, 1) ** 2
    # Start each elbow on the smoothest path round the arm which the wrists like.
    with torch.no_grad():
        ways = np.radians(np.arange(-180, 180, 12)); E = np.zeros((2, len(ways), n))
        for j, th in enumerate(ways):
            _, _, A = pose(torch.zeros(n, 3, dtype=D), torch.zeros(n, 3, dtype=D), torch.full((n, 2), float(th), dtype=D))
            for i, (s, k) in enumerate((("L", 1), ("R", -1))): E[i, j] = sum(np.maximum(np.abs(q.numpy() - rad(RANGE[nm][0])) - rad(RANGE[nm][1]), 0) ** 2 * 10 + (q.numpy() - rad(RANGE[nm][0])) ** 2 * .3 for q, nm in zip(wrist(A[s][0], A[s][3], A[s][4], k), ("bend", "ulnar", "turn"))) + bent[s].numpy() * (1 - np.cos(th)) * .5
        d = np.abs((ways[:, None] - ways[None] + np.pi) % (2 * np.pi) - np.pi) ** 2 * 5 * (fps / 30)
        for i in range(2):
            C = E[i, :, 0].copy(); back = np.zeros((n, len(ways)), int)
            for f in range(1, n): q = C[:, None] + d; back[f] = q.argmin(0); C = q.min(0) + E[i, :, f]
            j = int(C.argmin()); path = np.zeros(n)
            for f in range(n - 1, -1, -1): path[f] = ways[j]; j = back[f, j]
            from scipy.ndimage import gaussian_filter1d
            S0[:, i] = tt(gaussian_filter1d(np.unwrap(path), 2.0 * fps / 30))
    cur = [torch.zeros(n, m, dtype=D) for m in (3, 3, 2, 2)]
    for gap, it in ((5, 80), (2.5, 120), (1.25, 160)):
        Bs = basis(gap); inv = torch.linalg.pinv(Bs); X = [(inv @ v).clone().requires_grad_(True) for v in cur]
        opt = torch.optim.LBFGS(X, lr=1, max_iter=it, history_size=40, line_search_fn="strong_wolfe", tolerance_change=1e-10)
        def f(): opt.zero_grad(); c = sum(cost(*(Bs @ v for v in X)).values()); c.backward(); return c
        opt.step(f); cur = [(Bs @ v).detach() for v in X]
    with torch.no_grad():
        c = cost(*cur); R, P, A = pose(*cur); w = {s: [np.degrees(q.numpy()) for q in wrist(A[s][0], A[s][3], A[s][4], 1 if s == "L" else -1)] for s in "LR"}
        if say:
            lim = " ".join(f"{s}:{nm} {int(q.min())}..{int(q.max())}" for s in "LR" for nm, q in zip(("bend", "uln", "turn"), w[s])); print("   grip", say, {k: round(float(v), 1) for k, v in c.items()}, lim, flush=True)
            if say.startswith("dbg"):
                for f in range(0, n, 6): print("    ", round(float(t[f]), 1), "ax", np.round(R[f, :, 1].numpy(), 2), "want", np.round(ax0[f], 2), "face", np.round(R[f, :, 2].numpy(), 2), "want", np.round(R0[f, :, 2].numpy(), 2), "mid", round(float((P[f] + R[f, :, 1] * .118 - midt[f]).norm()), 2), *(f"{s}:" + "/".join(str(int(q[f])) for q in w[s]) for s in "LR"))
        return dict(top=P.numpy(), bat=R.numpy(), hand={s: A[s][0].numpy() for s in "LR"}, wrist={s: A[s][1].numpy() for s in "LR"}, elbow={s: A[s][2].numpy() for s in "LR"}, angles=w)
