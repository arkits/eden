"""Raw motion -> the game's skeleton: limbs by IK, planted feet, the bat between the gloves, loops and events."""
import sys, json, pathlib, struct
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from rigmath import *
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from score import CLIPS, KEEP
RAW = pathlib.Path.home() / ".cache/eden-motion/raw"; ROOT = pathlib.Path(__file__).resolve().parents[3]; OUT = ROOT / "tools/out/motion"; OUT.mkdir(parents=True, exist_ok=True)
SN = json.loads((pathlib.Path(__file__).parent / "soma77.json").read_text()); SI = {n: i for i, n in enumerate(SN)}
SOLE = .062; ANK = .1066
CORE = dict(hips="Hips", spine="Spine1", spine2="Spine2", chest="Chest", head="Head", clavicle_L="LeftShoulder", clavicle_R="RightShoulder")
KEYSIDE = (("L", "Left", 1.0), ("R", "Right", -1.0))
FR = {}
for s, S, k in KEYSIDE:
    d = rest(f"forearm_{s}") - rest(f"upperarm_{s}"); f = rest(f"hand_{s}") - rest(f"forearm_{s}"); n = np.cross(unit(d), unit(f))
    FR[s] = dict(up=yn(d, n), fo=yn(f, n), th=yn(rest(f"shin_{s}") - rest(f"thigh_{s}"), np.array([1.0, 0, 0])), sh=yn(rest(f"foot_{s}") - rest(f"shin_{s}"), np.array([1.0, 0, 0])),
        l=[np.linalg.norm(rest(a) - rest(b)) for a, b in ((f"upperarm_{s}", f"forearm_{s}"), (f"forearm_{s}", f"hand_{s}"), (f"thigh_{s}", f"shin_{s}"), (f"shin_{s}", f"foot_{s}"))],
        toe=np.degrees(np.arctan2(*(rest(f"toe_{s}") - rest(f"foot_{s}"))[[0, 2]])))
def resample(m, n, rot=False):
    t0 = np.linspace(0, 1, len(m)); t1 = np.linspace(0, 1, n)
    if not rot: return CubicSpline(t0, m, axis=0)(t1)
    q = Q.from_matrix(m.reshape(-1, 3, 3)).as_quat().reshape(*m.shape[:-2], 4)
    for i in range(1, len(q)): q[i] *= np.where((q[i] * q[i - 1]).sum(-1, keepdims=True) < 0, -1, 1)
    v = unit(CubicSpline(t0, q, axis=0)(t1)); return Q.from_quat(v.reshape(-1, 4)).as_matrix().reshape(*v.shape[:-1], 3, 3)
class Body:
    """World rotations and positions of every bone over time."""
    def __init__(s, n): s.n = n; s.R = np.tile(np.eye(3), (n, len(BN), 1, 1)); s.P = np.tile(REST, (n, 1, 1)); s.fixed = {}
    def r(s, b): return s.R[:, BI[b]]
    def p(s, b): return s.P[:, BI[b]]
    def set(s, b, R=None, P=None):
        i = BI[b]; j = BP[i]
        if R is not None: s.R[:, i] = R
        s.P[:, i] = P if P is not None else s.P[:, j] + mv(s.R[:, j], REST[i] - REST[j])
def plant(P, on, ramp):
    """Correction which holds a point still while it is on the ground, faded either side."""
    n = len(P); c = np.zeros((n, 3)); w = np.zeros(n); i = 0
    while i < n:
        if not on[i]: i += 1; continue
        j = i
        while j < n and on[j]: j += 1
        if j - i > 2:
            a = P[i:j].mean(0) if j - i < 14 else None
            fix = (P[i:j].mean(0) if a is not None else np.stack([gaussian_filter1d(P[i:j, k], 1e3) for k in range(3)], -1)) - P[i:j]
            c[i:j] = fix
            for q in range(1, ramp + 1):
                e = 1 - ease(q / (ramp + 1))
                if i - q >= 0 and not on[i - q]: c[i - q] += fix[0] * e
                if j + q - 1 < n and not on[j + q - 1]: c[j + q - 1] += fix[-1] * e
        i = j
    return c
def body(name, c):
    d = np.load(RAW / f"{c.get('src', name)}.npz"); k = c.get("pick", KEEP.get(c.get("src", name), 0)); G = d["G"][k].astype(float); X = d["X"][k].astype(float)
    hz = int(d["hz"]) if "hz" in d else 30
    a, b = c.get("cut", (0, len(G) * 30 / hz)); fps = c.get("fps", hz); n = (len(G) - 1) * fps // hz + 1
    if c.get("mirror"):
        M = np.diag([-1.0, 1, 1]); m = [SI[x.replace("Left", "@").replace("Right", "Left").replace("@", "Right")] for x in SN]; G = M @ G[:, m] @ M; X = X[:, m] * [-1, 1, 1]
    G, X = resample(G, n, True), resample(X, n)
    if "erect" in c:  # lift the chest, then the head, in degrees
        legs = [i for i, x_ in enumerate(SN) if x_ == "Hips" or any(q in x_ for q in ("Leg", "Shin", "Foot", "Toe"))]; top = [i for i in range(len(SN)) if i not in legs]; skull = [i for i, x_ in enumerate(SN) if any(q in x_ for q in ("Head", "Neck2", "Jaw", "Eye"))]
        for part, piv, a_ in ((top, "Spine1", c["erect"][0]), (skull, "Neck1", c["erect"][1])):
            side = unit(np.cross([0, 1.0, 0], G[:, 0, :, 2])); R_ = Q.from_rotvec(side * -np.radians(a_)).as_matrix(); o_ = X[:, SI[piv]][:, None].copy()
            X[:, part] = o_ + np.einsum("tij,tbj->tbi", R_, X[:, part] - o_); G[:, part] = R_[:, None] @ G[:, part]
        G[:, SI["Spine1"]] = slerp(G[:, SI["Hips"]], G[:, SI["Spine2"]], .45)
    if "level" in c:  # take the sideways tilt out of the head
        i_, k_ = SI["Head"], SI["Neck2"]; H = G[:, i_]; z_ = H[:, :, 2]; flat = np.stack([unit(np.cross([0, 1.0, 0], z_)), np.zeros_like(z_), z_], -1); flat[:, :, 1] = np.cross(z_, flat[:, :, 0]); D = slerp(H, flat, c["level"]); G[:, k_] = slerp(G[:, k_], D @ T(H) @ G[:, k_], .5); G[:, i_] = D
    if "hang" in c:  # arms at ease: swing them back and in, straighten the elbow, turn the palms to the thighs (degrees)
        back_, in_, straight, palm_ = c["hang"]; body_ = G[:, SI["Chest"]]; fwd = unit(body_[:, :, 2] * [1, 0, 1]); lat = unit(np.cross([0, 1.0, 0], fwd))
        for S_, k_ in (("Left", 1), ("Right", -1)):
            a_, e_, h_ = (SI[S_ + q] for q in ("Arm", "ForeArm", "Hand")); chain = [i for i, q in enumerate(SN) if q.startswith(S_) and not any(w in q for w in ("Leg", "Shin", "Foot", "Toe", "Shoulder"))]
            M_ = (Q.from_rotvec(lat * np.radians(back_)) * Q.from_rotvec(fwd * -k_ * np.radians(in_))).as_matrix(); o_ = X[:, a_][:, None].copy(); X[:, chain] = o_ + np.einsum("tij,tbj->tbi", M_, X[:, chain] - o_); G[:, chain] = M_[:, None] @ G[:, chain]
            u_, v_ = unit(X[:, e_] - X[:, a_]), unit(X[:, h_] - X[:, e_]); ax = np.cross(v_, u_); M_ = Q.from_rotvec(ax * straight).as_matrix(); fore = [i for i in chain if i != a_]; o_ = X[:, e_][:, None].copy(); X[:, fore] = o_ + np.einsum("tij,tbj->tbi", M_, X[:, fore] - o_); G[:, fore] = M_[:, None] @ G[:, fore]
            v_ = unit(X[:, h_] - X[:, e_]); G[:, h_] = Q.from_rotvec(v_ * k_ * np.radians(palm_)).as_matrix() @ G[:, h_]
    g = lambda j: G[:, SI[j]]; x = lambda j: X[:, SI[j]]
    B = Body(n); hip = x("Hips") + [0, -.018 + c.get("lift", 0), 0]
    # Heels and toes: work out what is planted before anything moves.
    ankle, foot = {}, {}
    for s, S, _ in KEYSIDE:
        R = g(S + "Foot"); A = R @ ry(-FR[s]["toe"]); sole = x(S + "Foot") - R[:, :, 1] * SOLE; heel = sole - R[:, :, 2] * .05; ball = x(S + "ToeBase") - R[:, :, 1] * .012
        up = lambda p: p[:, 1]; sp = lambda p: np.linalg.norm(np.gradient(gaussian_filter1d(p, 1.0 * fps / 30, axis=0), 1 / fps, axis=0), axis=-1)
        lim = c.get("still", .45); on_h, on_b = (sp(heel) < lim) & (up(heel) < .055), (sp(ball) < lim) & (up(ball) < .05)
        low = np.minimum(np.minimum(heel[:, 1], ball[:, 1]), 0); on = on_h | on_b
        if c.get("free"): on[:] = False
        tgt = np.where(on_b[:, None], ball, heel); fix = plant(np.where(on[:, None], tgt, 0), on, 4 * fps // 30)
        fix[:, 1] = -np.where(on, np.minimum(heel[:, 1], ball[:, 1]), 0); fix[:, 1] = gaussian_filter1d(np.where(on, fix[:, 1], -low), 1.2 * fps / 30)
        ankle[s] = sole + fix + A[:, :, 1] * ANK; foot[s] = A
        after = ankle[s] - A[:, :, 1] * ANK; under = np.minimum(np.minimum((after - A[:, :, 2] * .06)[:, 1], (after + A[:, :, 2] * .19)[:, 1]), 0); ankle[s][:, 1] -= under * .9
    # Keep the pelvis within reach of both feet.
    if not c.get("free"):
        drop = np.zeros(n)
        for s, _, _ in KEYSIDE:
            j = hip + mv(g("Hips"), rest(f"thigh_{s}") - rest("hips")); v = ankle[s] - j; far = np.linalg.norm(v, axis=-1) - .872; near = ankle[s][:, 1] < .24
            drop = np.maximum(drop, np.where((far > 0) & near, far / np.maximum(-v[:, 1] / np.linalg.norm(v, axis=-1), .35), 0))
        hip[:, 1] -= gaussian_filter1d(np.minimum(drop, .09), 1.5 * fps / 30)
    B.set("hips", g("Hips"), hip)
    for b_, j in CORE.items():
        if b_ != "hips": 
            if b_ == "head": B.set("neck", slerp(g("Neck1"), g("Neck2"), .6))
            B.set(b_, g(j))
    for s, S, k_ in KEYSIDE:
        f = FR[s]; hipj = f"thigh_{s}"; B.set(hipj); a0 = B.p(hipj); soft = x(S + "Leg"); knee, an = two_bone(a0, ankle[s], x(S + "Shin") - soft + a0 + g(S + "Shin")[:, :, 2] * .12, *f["l"][2:])
        side = unit(g(S + "Leg")[:, :, 0] * .5 + g(S + "Shin")[:, :, 0] * .5); bend = np.cross(unit(knee - a0), unit(an - knee)); q = np.clip(np.linalg.norm(bend, axis=-1, keepdims=True) * 3, 0, 1)
        hinge = unit(side * (1 - q) + unit(bend) * q)
        B.set(hipj, yn(knee - a0, hinge) @ f["th"].T); B.set(f"shin_{s}", yn(an - knee, hinge) @ f["sh"].T, knee); B.set(f"foot_{s}", foot[s], an)
        tb = T(g(S + "Foot")) @ g(S + "ToeBase"); C = ry(FR[s]["toe"]); B.set(f"toe_{s}", foot[s] @ (C @ tb @ C.T))
        arm(B, s, x(S + "Hand") + (hip - x("Hips")), x(S + "ForeArm") - x(S + "Arm"), g(S + "Arm"), g(S + "Hand"), x, S)
    B.fps, B.cut = fps, (int(a * fps / 30), min(n, int((b - 1) * fps / 30) + 1) if "cut" in c else n); return B
def arm(B, s, wrist, up_dir, gu, gh, x=None, S=None, exact=False):
    f = FR[s]; B.set(f"upperarm_{s}"); a = B.p(f"upperarm_{s}"); k = 1 if s == "L" else -1
    if not exact:
        # Match the reach when the hands meet, the arm's own line when they are apart.
        gap = np.linalg.norm(x("LeftHand") - x("RightHand"), axis=-1)[:, None]; w = ease((gap - .25) / .3)
        d1 = unit(up_dir); d2 = unit(x(S + "Hand") - x(S + "ForeArm")); wrist = wrist * (1 - w) + (a + d1 * f["l"][0] + d2 * f["l"][1]) * w
    el, wr = two_bone(a, wrist, a + up_dir, *f["l"][:2]); d, e = unit(el - a), unit(wr - el); bend = np.cross(d, e); q = np.clip(np.linalg.norm(bend, axis=-1, keepdims=True) * 3, 0, 1)
    if exact: n = B.hinge[s] * (1 - q) + unit(bend) * q
    else: n = -k * gu[:, :, 1] * (1 - q) + unit(bend) * q; B.hinge = getattr(B, "hinge", {}); B.hinge[s] = unit(n)
    B.set(f"upperarm_{s}", yn(d, n) @ f["up"].T); B.set(f"forearm_{s}", yn(e, n) @ f["fo"].T, el)
    if gh is not None:
        # T-pose hand: fingers along the arm, palm down.
        A = np.stack([np.array([0, 0, -1.0]) * k, np.array([k * 1.0, 0, 0]), np.array([0, -1.0, 0])], -1); A[:, 0] = np.cross(A[:, 1], A[:, 2]); B.set(f"hand_{s}", gh @ A @ HAND[s].T, wr)
    else: B.P[:, BI[f"hand_{s}"]] = wr
    return wr
def keyed(rows, t, kind="axis"):
    """Smooth path through (time, direction) keys at constant-ish angular speed, without overshoot."""
    ts = np.array([r[0] for r in rows], float); v = unit(np.array([r[1] for r in rows], float))
    ang = np.concatenate([[0], np.cumsum(np.arccos(np.clip((v[1:] * v[:-1]).sum(-1), -1, 1)))]); out = PchipInterpolator(ts, v, axis=0)(np.clip(t, ts[0], ts[-1])); return unit(out)
def hold_bat(B, c, t):
    """Both gloves on the handle: the bat follows the hands' path, the wrists follow the bat."""
    ax_, face = keyed([(r[0], r[1]) for r in c["bat"]], t), np.array([r[2] for r in c["bat"]], float)
    fz = PchipInterpolator([r[0] for r in c["bat"]], face, axis=0)(np.clip(t, c["bat"][0][0], c["bat"][-1][0])); bat = fr(ax_, fz); one = np.interp(t, *zip(*c.get("left", [(0, 0)])))[:, None]
    palm = lambda s, d: (np.stack([-(1 if s == "L" else -1) * ax_, d, np.cross(-(1 if s == "L" else -1) * ax_, d)], -1))
    fore = {s: unit(B.p(f"hand_{s}") - B.p(f"forearm_{s}")) for s in "LR"}
    mid = (B.p("hand_L") * (1 + one) + B.p("hand_R") * (1 - one)) / 2
    along = {}
    for s, k in (("L", 1), ("R", -1)):
        v = fore[s] * .75 + np.cross(np.cross(ax_, unit(B.p("chest") + [0, -.1, 0] - mid)), ax_) * -.35; v = v - (v * ax_).sum(-1, keepdims=True) * ax_; along[s] = unit(gaussian_filter1d(unit(v), 1.5 * B.fps / 30, axis=0))
        along[s] = unit(along[s] - (along[s] * ax_).sum(-1, keepdims=True) * ax_)
    if "lift" in c: pass
    top0 = mid + sum(mv(palm(s, along[s]), np.array([0, .102, .036])) for s in "LR") / 2 - ax_ * .123
    top = top0
    toe = top + ax_ * .86; under = np.minimum(toe[:, 1] - c.get("floor", .012), 0); top = top - np.array([0, 1.0, 0]) * gaussian_filter1d(under, 1.0 * B.fps / 30)[:, None]
    if "at" in c:  # pin the middle of the blade at contact
        pass
    want = {}
    for it in range(3):
        slip = []
        for s, k in (("L", 1), ("R", -1)):
            R = palm(s, along[s]); w = top + ax_ * (.123 - k * .053) - mv(R, np.array([0, .102, .036])); 
            if s == "R": w = w * (1 - one) + B.p("hand_R") * one if it == 0 else w * (1 - one) + want["R0"] * one
            if it == 0 and s == "R": want["R0"] = B.p("hand_R").copy()
            sh = B.p(f"upperarm_{s}"); far = np.linalg.norm(w - sh, axis=-1, keepdims=True); reach = sum(FR[s]["l"][:2]) - .004; slip.append((sh - w) / far * np.maximum(far - reach, 0) * ((1 - one) if s == "R" else 1)); want[s] = (R, w)
        move = slip[0] + slip[1]; top = top + gaussian_filter1d(move, .6 * B.fps / 30, axis=0) * (1.0 if it else .9)
    for s, k in (("L", 1), ("R", -1)):
        R, w = want[s]; free = one if s == "R" else 0 * one; old = B.r(f"hand_{s}").copy(); w = w + 0
        w = top + ax_ * (.123 - k * .053) - mv(R, np.array([0, .102, .036])) if s == "L" else (top + ax_ * .176 - mv(R, np.array([0, .102, .036]))) * (1 - one) + want["R0"] * one
        far = w - B.p(f"upperarm_{s}"); L = np.linalg.norm(far, axis=-1, keepdims=True); reach = sum(FR[s]["l"][:2]) - .004; over = np.maximum(L - reach, 0)
        B.P[:, BI[f"clavicle_{s}"]] += far / L * np.minimum(over, .05)  # the shoulder girdle gives a little
        arm(B, s, w, B.p(f"forearm_{s}") - B.p(f"upperarm_{s}"), None, None, exact=True); H = R @ HAND[s].T; B.set(f"hand_{s}", slerp(H, old, free[:, 0]), B.p(f"hand_{s}"))
    B.fixed["socket_bat"] = True; B.P[:, BI["socket_bat"]] = top; B.R[:, BI["socket_bat"]] = bat
def carry(B, c):
    """One-handed: the bat rides in the left fist, and the wrist steers it towards where it is aimed."""
    R = B.r("hand_L") @ HAND["L"]; tl = c.get("tilt", 0); ax_ = unit(-R[:, :, 0] * (1 - tl) + R[:, :, 1] * tl)
    if "aim" in c:
        *d, w = c["aim"]; to = unit(ax_ * (1 - w) + unit(np.array(d, float)) * w); turn = np.cross(ax_, to); s = np.linalg.norm(turn, axis=-1, keepdims=True); by = np.arctan2(s, (ax_ * to).sum(-1, keepdims=True)); by = np.minimum(by, np.radians(70))
        M = Q.from_rotvec(turn / np.maximum(s, 1e-9) * by).as_matrix(); ax_ = mv(M, ax_); R = M @ R; B.set("hand_L", M @ B.r("hand_L"), B.p("hand_L"))
    B.P[:, BI["socket_bat"]] = B.p("hand_L") + mv(R, np.array([0, .102, .036])) - ax_ * c.get("choke", .07); B.R[:, BI["socket_bat"]] = fr(ax_, R[:, :, 2]); B.fixed["socket_bat"] = True
def finish(name, c):
    B = body(name, c); t = np.arange(B.n) / B.fps * 30 - B.cut[0] * 30 / B.fps
    if "bat" in c: hold_bat(B, c, t)
    elif c.get("carry"): carry(B, c)
    lo, hi = B.cut; R, P = B.R[lo:hi], B.P[lo:hi]; n = len(R); info = dict(loop=bool(c.get("loop")), events={})
    # Fingers.
    local = np.einsum("tbji,tbjk->tbik", R[:, [max(p, 0) for p in BP]], R); local[:, 0] = R[:, 0]; off = np.einsum("tbji,tbj->tbi", R[:, [max(p, 0) for p in BP]], P - P[:, [max(p, 0) for p in BP]]); off[:, 0] = P[:, 0]
    keep = {i for i, b in enumerate(BN) if b in ("hips",)} | ({BI["socket_bat"]} if B.fixed.get("socket_bat") else set())
    for i in range(1, len(BN)):
        if i not in keep: off[:, i] = REST[i] - REST[BP[i]]
    if "bat" in c:
        for s in "LR": i = BI[f"clavicle_{s}"]; j = BP[i]; off[:, i] = np.einsum("tji,tj->ti", R[:, j], P[:, i] - P[:, j]); keep.add(i)
    if not B.fixed.get("socket_bat"): local[:, BI["socket_bat"]] = np.eye(3)
    ts = np.arange(n) / B.fps * 30
    for h, s in enumerate("LR"):
        rows = c.get("fingers", [(0, "relaxed", "relaxed")]); 
        for r0, r1 in zip(rows, rows[1:] + [rows[-1]]):
            m = ts >= r0[0]; w = ease((ts - r0[0]) / max(r1[0] - r0[0], 1e-6)) if r1 is not r0 else np.zeros(n); a, b = fingers(r0[1 + h], s), fingers(r1[1 + h], s)
            for bone in a: local[m, BI[bone]] = slerp(np.tile(a[bone], (n, 1, 1)), np.tile(b[bone], (n, 1, 1)), w)[m]
    unyaw = c.get("unyaw")
    if unyaw:
        f = R[:, 0] @ np.array([0, 0, 1.0]); y = gaussian_filter1d(np.unwrap(np.arctan2(f[:, 0], f[:, 2])), 1.5); U = Q.from_rotvec(np.outer(-y, [0, 1.0, 0])).as_matrix(); local[:, 0] = U @ local[:, 0]
        info["rootRotation"] = [[round(i / B.fps, 5), round(float(v - y[0]), 5)] for i, v in enumerate(y)]
    if c.get("loop"):
        local, off, n, speed = loop(local, off, P[:, 0], B.fps, c, P); B.fps *= c.get("tempo", 1); speed *= c.get("tempo", 1)
        if speed: info["speed"] = round(speed, 3)
        info["rootMotion"] = [[round(i / B.fps, 5), 0, 0, round(speed * i / B.fps, 5)] for i in range(n)] if speed else [[0, 0, 0, 0], [round((n - 1) / B.fps, 5), 0, 0, 0]]
    else:
        o = P[:, 0] * [1, 0, 1]; base = o[0] if not c.get("origin") else np.zeros(3); info["rootMotion"] = [[round(i / B.fps, 5), *[round(float(v), 5) for v in o[i] - base]] for i in range(n)]; off[:, 0] = P[:, 0] * [0, 1, 0]
        for ev, f in ([c["event"]] if "event" in c else []):
            i = int(round(f * B.fps / 30)); info["events"][ev] = round(i / B.fps, 5); q = P[i] - o[i]; r = R[i]; k = lambda b_, v: q[BI[b_]] + r[BI[b_]] @ np.array(v)
            cup = lambda: sum(q[BI[f"hand_{s}"]] + r[BI[f"hand_{s}"]] @ HAND[s] @ np.array([0, .11, .045]) for s in "LR") / 2; ball = lambda: q[BI["socket_ball"]]
            q[BI["socket_ball"]] = q[BI["hand_R"]] + r[BI["hand_R"]] @ (rest("socket_ball") - rest("hand_R"))
            info[ev + "Point"] = [round(float(v), 5) for v in (k("socket_bat", (0, c.get("sweet", .69), .018)) if ev == "contact" else cup() if c.get("cup") else ball())]
    info["duration"] = round((n - 1) / B.fps, 5); info["fps"] = B.fps; return local, off, sorted(keep), info
def strides(P):
    """Frames at which the right foot passes the left, going forward: one full cycle apart."""
    f = gaussian_filter1d(P[:, BI["foot_R"], 2] - P[:, BI["foot_L"], 2], 1.0); return [i + 1 for i in range(len(f) - 1) if f[i] < 0 <= f[i + 1]]
def loop(local, off, hip, fps, c, P=None):
    """Cut the best-matching cycle and spread the small mismatch over it."""
    n = len(local); v = Q.from_matrix(local.reshape(-1, 3, 3)).as_rotvec().reshape(n, -1); lo, hi = [int(x * fps / 30) for x in c["loop"]]; best = (1e9,); w = np.repeat([.0 if any(k in b for k in ("0", "socket", "twist", "sleeve", "hem", "eye")) else 1 for b in BN], 3)
    def dist(i, j): return (((v[i] - v[j]) * w) ** 2).sum() + 4 * (((v[i + 1] - v[i] - v[j + 1] + v[j]) * w) ** 2).sum() + 8 * (hip[i, 1] - hip[j, 1]) ** 2
    if c.get("whole"): a, b = 0, n - 1
    elif c.get("gait"):
        z = strides(P); m = np.median(np.diff(z)); print("   strides", z)
        for i, j in zip(z, z[1:]):
            if i < 2 or j > n - 3 or abs(j - i - m) > 2 * fps / 30: continue
            d = dist(i, j) + 40 * abs(np.hypot(*(hip[j] - hip[i])[[0, 2]]) / (j - i) - np.hypot(*(hip[-1] - hip[0])[[0, 2]]) / n)
            if d < best[0]: best = (d, i, j)
        _, a, b = best
    else:
        for i in range(int(.12 * n), n - lo - 2):
            for L in range(lo, min(hi, n - i - 2) + 1):
                d = dist(i, i + L) + (.02 * ((L - c["beat"]) / 2) ** 2 if "beat" in c else 0)
                if d < best[0]: best = (d, i, i + L)
        _, a, b = best
    m = b - a + 1; t = np.linspace(0, 1, m); w_ = min(a, int(.45 * m)) if c.get("gait") else 0
    A = local[a - w_:b + 1].copy(); O = off[a - w_:b + 1].copy(); h = hip[a - w_:b + 1]; run = (h[-1] - h[w_]) / (m - 1)
    trav = np.hypot(*(h[-1] - h[w_])[[0, 2]]); walk = trav > .5; line = h[w_] + run * (np.arange(len(h)) - w_)[:, None]; res = (h - line) if walk else (h - h[w_:].mean(0)); res[:, 1] = h[:, 1] - run[1] * (np.arange(len(h)) - w_)
    if w_:
        # Fade the end of the cycle into the lead-up to its start, as one stride runs into the next.
        q = ease(np.arange(w_ + 1) / w_); tail = len(A) - 1 - w_; A[tail:] = slerp(A[tail:], A[:w_ + 1], np.tile(q[:, None], (1, A.shape[1]))); res[tail:] = res[tail:] * (1 - q[:, None]) + res[:w_ + 1] * q[:, None]
        A, O, res = A[w_:], O[w_:], res[w_:]
    else:
        e = Q.from_matrix(A[0]) * Q.from_matrix(A[-1]).inv()
        for i in range(m): A[i] = (Q.from_rotvec(e.as_rotvec() * (t[i])) * Q.from_matrix(A[i])).as_matrix()
    if walk: res[:, [0, 2]] -= res[:, [0, 2]].mean(0)
    else: res[:, [0, 2]] -= (h[-1] - h[0])[[0, 2]] * t[:, None]
    O[:, 0] = res; print("   loop", c.get("name", ""), a, b, round(best[0], 3)); return A, O, m, float(trav / (m - 1) * fps) if walk else 0
def glb(clips, path):
    J = dict(asset=dict(version="2.0", generator="eden motion"), scene=0, scenes=[dict(nodes=[0])], nodes=[], animations=[], accessors=[], bufferViews=[], buffers=[]); bin_ = bytearray()
    for i, b in enumerate(RIG): J["nodes"].append(dict(name=b["name"], translation=[float(x) for x in REST[i] - (REST[BP[i]] if BP[i] >= 0 else 0)], children=[j for j, p in enumerate(BP) if p == i]))
    for nd in J["nodes"]:
        if not nd["children"]: del nd["children"]
    def acc(a, typ, mm=False):
        a = np.ascontiguousarray(a, "<f4"); J["bufferViews"].append(dict(buffer=0, byteOffset=len(bin_), byteLength=a.nbytes)); bin_.extend(a.tobytes()); d = dict(bufferView=len(J["bufferViews"]) - 1, componentType=5126, count=len(a), type=typ)
        if mm: d.update(min=[float(a.min())], max=[float(a.max())])
        J["accessors"].append(d); return len(J["accessors"]) - 1
    skip = [i for i, b in enumerate(BN) if any(k in b for k in ("twist", "sleeve", "hem_", "eye_", "socket_ball"))]
    for name, (L, O, keep, info) in clips.items():
        a = dict(name=name, channels=[], samplers=[]); time = acc(np.arange(len(L)) / info["fps"], "SCALAR", True)
        for i in range(len(BN)):
            if i in skip or (BN[i] == "socket_bat" and i not in keep): continue
            q = Q.from_matrix(L[:, i]).as_quat(); 
            for t in range(1, len(q)):
                if (q[t] * q[t - 1]).sum() < 0: q[t] *= -1
            static = np.abs(q - q[0]).max() < 2e-4; one = acc(np.array([0.0]), "SCALAR", True) if static else None
            a["samplers"].append(dict(input=one if static else time, output=acc(q[:1] if static else q, "VEC4"), interpolation="LINEAR")); a["channels"].append(dict(sampler=len(a["samplers"]) - 1, target=dict(node=i, path="rotation")))
            if i in keep: a["samplers"].append(dict(input=time, output=acc(O[:, i], "VEC3"), interpolation="LINEAR")); a["channels"].append(dict(sampler=len(a["samplers"]) - 1, target=dict(node=i, path="translation")))
        J["animations"].append(a)
    while len(bin_) % 4: bin_.append(0)
    J["buffers"] = [dict(byteLength=len(bin_))]; js = json.dumps(J, separators=(",", ":")).encode(); js += b" " * (-len(js) % 4)
    pathlib.Path(path).write_bytes(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(bin_), 0x004E4942) + bytes(bin_))
if __name__ == "__main__":
    only = sys.argv[1:]; done = {}
    for w in [w for w in only if "@" in w]:  # drive_cover@2: look at sample 2 as drive_cover_s2
        n_, k_ = w.split("@"); CLIPS[f"{n_}_s{k_}"] = dict(CLIPS[n_], src=CLIPS[n_].get("src", n_), pick=int(k_)); only.append(f"{n_}_s{k_}")
    for name, c in CLIPS.items():
        if (only and name not in only) or not (RAW / f"{c.get('src', name)}.npz").exists(): continue
        done[name] = finish(name, dict(c, name=name)); i = done[name][3]; print(name, i["duration"], i.get("speed", ""), {k: v for k, v in i.items() if k.endswith("Point")}, flush=True)
    glb(done, OUT / "anims.glb"); (OUT / "anims.json").write_text(json.dumps({k: {a: b for a, b in v[3].items() if a != "fps"} for k, v in done.items()}, separators=(",", ":")))
    print(len(done), "clips", round((OUT / "anims.glb").stat().st_size / 1e6, 2), "MB; missing", [k for k in CLIPS if k not in done])
