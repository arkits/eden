"""Raw motion -> the game's skeleton: limbs by IK, planted feet, the bat between the gloves, loops and events."""
import sys, os, json, pathlib, struct
from functools import lru_cache
from multiprocessing import Pool
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from rigmath import *
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from score import CLIPS, KEEP
from refine import refine
import clap
import drawn
import field
import footwork
import grip
import reactions
import recovery
import shoulder
import umpire
from clear import bend, clear, clear_bat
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
def plant(heel, ball, on_h, on_b, ramp):
    """Cancel slip, letting the boot roll from heel strike to toe-off.

    Integrate the drift of the same landmark across each pair of frames.
    Switching the anchor position outright would move the ankle by a shoe
    length when the heel lifts. At a flat plant prefer the forefoot so the
    back foot of a batter can pivot around it.
    """
    on = on_h | on_b
    toe = (on_b[1:] & on_b[:-1]) | ~(on_h[1:] & on_h[:-1])
    drift = np.where(toe[:, None], np.diff(ball, axis=0), np.diff(heel, axis=0))
    P = np.vstack((np.zeros(3), np.cumsum(drift, axis=0)))
    n = len(P); c = np.zeros((n, 3)); i = 0
    while i < n:
        if not on[i]: i += 1; continue
        j = i
        while j < n and on[j]: j += 1
        if j - i > 2:
            fix = P[i:j].mean(0) - P[i:j]
            c[i:j] = fix
            for q in range(1, ramp + 1):
                e = 1 - ease(q / (ramp + 1))
                if i - q >= 0 and not on[i - q]: c[i - q] += fix[0] * e
                if j + q - 1 < n and not on[j + q - 1]: c[j + q - 1] += fix[-1] * e
        i = j
    return c


# Average orientations in delivery space (yaw, pitch, roll in degrees).
# The rig already carries the skull 37 mm forward of the neck. Copying
# the capture's neck flexion onto that offset pushes the chin too far out.
# Keep the side-on guard and crouches, with the eyes up the pitch.
POSTURE = {
    #               chest          neck           head
    "bat_idle":    ((-9, 8, 3),    (-6, 3, 1),    (-7, 2, 0)),
    "bat_stance":  ((-79, 36, 3),  (-49, 19, 2),  (-17, 5, 3)),
    "bat_trigger": ((-87, 37, -3), (-50, 20, 0),  (-17, 5, 2)),
    "ready":       ((-3, 49, 1),   (-2, 24, 1),   (-4, 2, 0)),
    "ready_2":     ((-6, 41, -4),  (-3, 18, -1),  (-7, 2, 1)),
    "keep_crouch": (None,          (-6, 22, 3),   (-4, 4, 1)),
}


def posture(B, name):
    """Change the neutral pose without filtering out the actor's movement."""
    for bone, target in zip(("chest", "neck", "head"), POSTURE[name]):
        if target is None:
            continue
        motion = Q.from_matrix(B.r(bone))
        neutral = Q.from_euler("YXZ", target, degrees=True)
        B.set(bone, (neutral * motion.mean().inv() * motion).as_matrix())
    for side, _, sign in KEYSIDE:
        bone = "clavicle_" + side
        rotation = B.r(bone)
        if name.startswith("bat_"):
            # The captured reach already depresses the shoulders. Start near
            # the bind height and let the two-hand solve add the reach once.
            local = T(B.r("chest")) @ rotation
            arm = rest("upperarm_" + side) - rest(bone)
            aim = [sign * .18, -.021, .026 if name == "bat_idle" else .052]
            rotation = B.r("chest") @ onto(mv(local, arm).mean(0), aim) @ local
        B.set(bone, rotation)


STEPS = footwork.STEPS | {k: c["boots"] for k, c in drawn.CLIPS.items() if "boots" in c}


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
    if "hang" in c: hang(G, X, c["hang"])
    t = np.arange(n) * 30 / fps - a
    if name.startswith("ump_"): umpire.motion(name, G, X, t)
    else: reactions.apply(name, G, X, t)
    # Seconds from the event the steps are timed to. A drawn clip counts from its start.
    steps = None if name not in STEPS else t / 30 if name in drawn.CLIPS else (t - c["event"][1]) / 30
    if steps is not None: footwork.trunk(STEPS[name], G, X, steps)
    g = lambda j: G[:, SI[j]]; x = lambda j: X[:, SI[j]]
    B = Body(n); B.fps = fps; hip = x("Hips") + [0, -.018 + c.get("lift", 0), 0]
    field.load_stance(name, hip, fps)
    if steps is not None: footwork.travel(STEPS[name], hip, steps)
    if name == "pickup_run":
        # The generated crouch rolls the pelvis almost 50 degrees, putting
        # each boot across the opposite knee. Keep the upper-body lean, but
        # carry the pelvis over two separate footfalls in the running lane.
        t = np.arange(n) / fps * 30
        gather_weight = ease((t - 5) / 8) * (1 - ease((t - 25) / 10))
        # Sink into the loaded leg so the palm can reach the grass.
        hip[:, 1] -= .058 * np.exp(-((t - c["event"][1]) / 4.2)**2)
        roll = np.arcsin(np.clip(g("Hips")[:, 1, 0], -1, 1))
        G[:, SI["Hips"]] = Q.from_rotvec(np.outer(-.72 * roll * gather_weight, [0, 0, 1])).as_matrix() @ g("Hips")
        for S, sign in (("Left", 1), ("Right", -1)):
            foot_x = x(S + "Foot")[:, 0]
            stride = sign * (foot_x - hip[:, 0])
            move = sign * gaussian_filter1d(np.maximum(.10 - stride, 0) * gather_weight, .045 * fps)
            for point in ("Foot", "ToeBase"):
                X[:, SI[S + point], 0] += move
            knee = x(S + "Shin")[:, 0]
            knee += gather_weight * (hip[:, 0] + sign * .135 - knee)
    # Heels and toes: work out what is planted before anything moves.
    ankle, foot = {}, {}
    for s, S, _ in KEYSIDE:
        R = g(S + "Foot"); A = R @ ry(-FR[s]["toe"]); sole = x(S + "Foot") - R[:, :, 1] * SOLE; heel = sole - R[:, :, 2] * .05; ball = x(S + "ToeBase") - R[:, :, 1] * .012
        up = lambda p: p[:, 1]; sp = lambda p: np.linalg.norm(np.gradient(gaussian_filter1d(p, 1.0 * fps / 30, axis=0), 1 / fps, axis=0), axis=-1)
        lim = c.get("still", .45); on_h, on_b = (sp(heel) < lim) & (up(heel) < .055), (sp(ball) < lim) & (up(ball) < .05)
        low = np.minimum(np.minimum(heel[:, 1], ball[:, 1]), 0); on = on_h | on_b
        if c.get("free"): on[:] = False
        fix = plant(heel, ball, on_h & on, on_b & on, 4 * fps // 30)
        fix[:, 1] = -np.where(on, np.minimum(heel[:, 1], ball[:, 1]), 0); fix[:, 1] = gaussian_filter1d(np.where(on, fix[:, 1], -low), 1.2 * fps / 30)
        ankle[s] = sole + fix + A[:, :, 1] * ANK; foot[s] = A
        after = ankle[s] - A[:, :, 1] * ANK; under = np.minimum(np.minimum((after - A[:, :, 2] * .06)[:, 1], (after + A[:, :, 2] * .19)[:, 1]), 0); ankle[s][:, 1] -= under * .9
    led = footwork.feet(STEPS[name], ankle, foot, steps, hip[0] * [1, 0, 1])[:, None] if steps is not None else np.zeros((n, 1))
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
    if name in POSTURE:
        posture(B, name)
    for s, S, k_ in KEYSIDE:
        f = FR[s]; hipj = f"thigh_{s}"; B.set(hipj); a0 = B.p(hipj); soft = x(S + "Leg"); pole = x(S + "Shin") - soft + g(S + "Shin")[:, :, 2] * .12; side = unit(g(S + "Leg")[:, :, 0] * .5 + g(S + "Shin")[:, :, 0] * .5)
        if steps is not None: pole += led * (footwork.knees(g("Hips"), foot[s]) * .4 - pole); side = unit(side + led * (g("Hips")[:, :, 0] - side))
        knee, an = two_bone(a0, ankle[s], a0 + pole, *f["l"][2:]); bend = np.cross(unit(knee - a0), unit(an - knee)); q = np.clip(np.linalg.norm(bend, axis=-1, keepdims=True) * 3, 0, 1)
        hinge = unit(side * (1 - q) + unit(bend) * q)
        B.set(hipj, yn(knee - a0, hinge) @ f["th"].T); B.set(f"shin_{s}", yn(an - knee, hinge) @ f["sh"].T, knee); B.set(f"foot_{s}", foot[s], an)
        tb = T(g(S + "Foot")) @ g(S + "ToeBase"); C = ry(FR[s]["toe"]); B.set(f"toe_{s}", foot[s] @ (C @ tb @ C.T))
        arm(B, s, x(S + "Hand") + (hip - x("Hips")), x(S + "ForeArm") - x(S + "Arm"), g(S + "Arm"), g(S + "Hand"), x, S)
    B.fps, B.cut = fps, (int(a * fps / 30), min(n, int((b - 1) * fps / 30) + 1) if "cut" in c else n); return B
def hang(G, X, to):
    """Arms at ease. `to` is where they hang on average, in degrees: upper arm forward and out, elbow bend, and how far
    the palm turns from facing the thigh towards facing back. The movement about that average is kept."""
    n = len(G); fwd = unit(G[:, SI["Chest"], :, 2] * [1, 0, 1]); lat = unit(np.cross([0, 1.0, 0], fwd)); W = np.stack([lat, np.tile([0, 1.0, 0], (n, 1)), fwd], -1)
    def swing(chain, at, M): o = X[:, at][:, None].copy(); X[:, chain] = o + np.einsum("tij,tbj->tbi", M, X[:, chain] - o); G[:, chain] = M[:, None] @ G[:, chain]
    def about(axis, deg): return Q.from_rotvec(axis * np.radians(deg)).as_matrix()
    ahead, out, bend, back = map(np.radians, to)
    for S, k in (("Left", 1), ("Right", -1)):
        a, e, h = (SI[S + q] for q in ("Arm", "ForeArm", "Hand")); chain = [i for i, q in enumerate(SN) if q.startswith(S) and not any(w in q for w in ("Leg", "Shin", "Foot", "Toe", "Shoulder"))]; fore = [i for i in chain if i != a]; hand = [i for i in fore if i != e]
        local = lambda v: mv(T(W), v)
        def bring(chain, at, now, want):
            m = unit(local(now).mean(0)); ax = np.cross(m, unit(want)); sn = np.linalg.norm(ax); R = Q.from_rotvec(ax / max(sn, 1e-9) * np.arctan2(sn, m @ unit(want))).as_matrix(); swing(chain, at, W @ R @ T(W))
        up = np.array([k * np.sin(out), -np.cos(out) * np.cos(ahead), np.sin(ahead)]); bring(chain, a, unit(X[:, e] - X[:, a]), up)
        # The forearm bends forward and a little in, as it does when the arm hangs.
        low = up * np.cos(bend) + unit(np.array([-k * .30, 0, 1.0]) - up * (np.array([-k * .30, 0, 1.0]) @ up)) * np.sin(bend); bring(fore, e, unit(X[:, h] - X[:, e]), low)
        f = unit(X[:, h] - X[:, e]); bring(hand, h, G[:, h, :, 0] * k, unit(local(f).mean(0)))
        palm = np.array([-k * np.cos(back), 0, -np.sin(back)]); lf = unit(local(f).mean(0)); now = local(-G[:, h, :, 1]).mean(0); flat = lambda v: unit(v - lf * (v @ lf)); p, q = flat(now), flat(palm)
        swing(hand, h, about(f, np.degrees(np.arctan2(np.cross(p, q) @ lf, p @ q))))
def soft(x, lo, hi, give=.25):
    """Clamp with rounded corners: movement slows as it nears the end of the joint's range."""
    m = (hi - lo) * give; y = np.where(x > hi - m, hi - m * np.exp(-(np.maximum(x - hi + m, 0)) / m), x); return np.where(x < lo + m, lo + m * np.exp(-(np.maximum(lo + m - x, 0)) / m), y)
BEND = (9, 138); ROLL = (-78, 78); WRIST = (62, 30)  # degrees: elbow; forearm roll from thumb-up; wrist flexion and deviation
def spread(x, fast, fps, sd):
    """Smooth a path only around the frames flagged as too fast."""
    m = np.clip(gaussian_filter1d(fast.astype(float), sd * fps / 30) * 4, 0, 1); return m, gaussian_filter1d(x, sd * fps / 30, axis=0)
def calm_turn(n, e, fps, top=1100):
    """Hold the turn of the elbow's hinge about the forearm to a speed (degrees a second) that reads as an arm turning, not a flip."""
    turn = np.zeros(len(n)); ref = [n[0]]
    for t in range(1, len(n)):
        r = ref[-1] - (ref[-1] @ e[t]) * e[t]; r = r / max(np.linalg.norm(r), 1e-6); ref.append(r); turn[t] = np.arctan2(np.cross(r, n[t]) @ e[t], r @ n[t])
    ref = np.array(ref); turn = np.unwrap(turn)
    for _ in range(4):
        v = np.abs(np.gradient(turn)) * fps
        if v.max() < np.radians(top): break
        m, sm = spread(turn, v > np.radians(top * .8), fps, 1.6); turn = turn * (1 - m) + sm * m
    return unit(mv(Q.from_rotvec(e * turn[:, None]).as_matrix(), ref))
def calm_wrist(L, fps, top=1000):
    """The same for the hand on the end of the forearm (local rotations)."""
    q = Q.from_matrix(L).as_quat()
    for i in range(1, len(q)): q[i] *= -1 if q[i] @ q[i - 1] < 0 else 1
    for _ in range(5):
        v = np.zeros(len(q)); d = (Q.from_quat(q[:-1]).inv() * Q.from_quat(q[1:])).magnitude() * fps; v[1:] = d; v[:-1] = np.maximum(v[:-1], d)
        if v.max() < np.radians(top): break
        m, sm = spread(q, v > np.radians(top * .8), fps, 1.4); q = unit(q * (1 - m[:, None]) + sm * m[:, None])
    return Q.from_quat(q).as_matrix()
def reach_of(l1, l2, deg): return np.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * np.cos(np.radians(deg)))
def human(B, s, d, e, n, q, H):
    """Forearm roll and wrist within what a person can do. With the arm nearly straight the shoulder does the turning."""
    k = 1 if s == "L" else -1; fps = getattr(B, "fps", 30); palm = H[:, :, 2]; p = unit(palm - (palm * e).sum(-1, keepdims=True) * e)
    raw = np.degrees(np.arctan2((p * np.cross(e, n)).sum(-1), (p * n).sum(-1) * k)); ways = raw[:, None] + np.array([-360, 0, 360]); held = soft(ways, *ROLL)
    # Which way round: the cheapest path through the frames, so that a fast arm does not flip between the two ends of the range.
    cost = ((ways - held) / 60) ** 2; best = cost[0]; back = []
    for t in range(1, len(raw)):
        step = best[:, None] + ((held[t][None] - held[t - 1][:, None]) / 25) ** 2; back.append(step.argmin(0)); best = step.min(0) + cost[t]
    way = [int(best.argmin())]
    for b in back[::-1]: way.append(int(b[way[-1]]))
    way = np.array(way[::-1]); goal = held[np.arange(len(raw)), way]; near = np.abs(ways[np.arange(len(raw)), way] - goal) < 1; m = gaussian_filter1d((~near).astype(float), 2 * fps / 30); m = np.clip(m * 3, 0, 1)
    goal = goal * (1 - m) + gaussian_filter1d(goal, 1.5 * fps / 30) * m; over = np.radians(raw - goal); w = 1 - q[:, 0]
    n = unit(mv(Q.from_rotvec(e * (k * over * w)[:, None]).as_matrix(), n)); M = Q.from_rotvec(e * (-k * over * (1 - w))[:, None]).as_matrix(); H = M @ H; p = mv(M, p)
    F = fr(e, p); v = np.degrees(Q.from_matrix(T(F) @ H).as_rotvec()); v = np.stack([soft(v[:, 0], -WRIST[0], WRIST[0]), v[:, 1], soft(v[:, 2], -WRIST[1], WRIST[1])], -1)
    return n, F @ Q.from_rotvec(np.radians(v)).as_matrix()
def arm(B, s, wrist, up_dir, gu, gh, x=None, S=None, exact=False):
    f = FR[s]; B.set(f"upperarm_{s}"); a = B.p(f"upperarm_{s}"); k = 1 if s == "L" else -1
    if not exact:
        # Match the reach when the hands meet, the arm's own line when they are apart.
        gap = np.linalg.norm(x("LeftHand") - x("RightHand"), axis=-1)[:, None]; w = ease((gap - .25) / .3)
        d1 = unit(up_dir); d2 = unit(x(S + "Hand") - x(S + "ForeArm")); wrist = wrist * (1 - w) + (a + d1 * f["l"][0] + d2 * f["l"][1]) * w
        v = wrist - a; L = np.linalg.norm(v, axis=-1, keepdims=True); wrist = a + v / L * soft(L, reach_of(*f["l"][:2], BEND[1]), reach_of(*f["l"][:2], BEND[0]), .04)
    el, wr = two_bone(a, wrist, a + up_dir, *f["l"][:2]); d, e = unit(el - a), unit(wr - el); bend = np.cross(d, e); q = np.clip(np.linalg.norm(bend, axis=-1, keepdims=True) * 3, 0, 1)
    if exact: n = B.hinge[s] * (1 - q) + unit(bend) * q
    else: n = -k * gu[:, :, 1] * (1 - q) + unit(bend) * q; n = unit(n)
    if not exact:
        # A straight arm says nothing about which way its elbow points: carry the direction over from the bent frames around it.
        sure = np.clip(np.degrees(np.arcsin(np.clip(np.linalg.norm(bend, axis=-1, keepdims=True), 0, 1))) / 45, .02, 1) ** 2; sure = np.where((d * e).sum(-1, keepdims=True) < 0, 1, sure); sd = 2.2 * getattr(B, "fps", 30) / 30
        flow = unit(gaussian_filter1d(n * sure, sd, axis=0)); n = unit(n * sure + flow * (1 - sure)); n = unit(n - (n * e).sum(-1, keepdims=True) * e)
        n = calm_turn(n, e, getattr(B, "fps", 30))
    H = None
    if gh is not None:
        # T-pose hand: fingers along the arm, palm down.
        A = np.stack([np.array([0, 0, -1.0]) * k, np.array([k * 1.0, 0, 0]), np.array([0, -1.0, 0])], -1); A[:, 0] = np.cross(A[:, 1], A[:, 2]); n, H = human(B, s, d, e, n, q, gh @ A)
    if not exact: B.hinge = getattr(B, "hinge", {}); B.hinge[s] = n
    B.set(f"upperarm_{s}", yn(d, n) @ f["up"].T); B.set(f"forearm_{s}", yn(e, n) @ f["fo"].T, el)
    if H is not None: F = B.r(f"forearm_{s}"); B.set(f"hand_{s}", F @ calm_wrist(T(F) @ H @ HAND[s].T, getattr(B, "fps", 30)), wr)
    else: B.P[:, BI[f"hand_{s}"]] = wr
    return wr
def keyed(rows, t, kind="axis"):
    """Smooth path through (time, direction) keys at constant-ish angular speed, without overshoot."""
    ts = np.array([r[0] for r in rows], float); v = unit(np.array([r[1] for r in rows], float))
    ang = np.concatenate([[0], np.cumsum(np.arccos(np.clip((v[1:] * v[:-1]).sum(-1), -1, 1)))]); out = PchipInterpolator(ts, v, axis=0)(np.clip(t, ts[0], ts[-1])); return unit(out)
def pull(c, f, k):
    """How firmly a bat key is meant: (direction, face). Contact is exact; what comes before and after is up to the hands."""
    if len(k) > 3: return k[3]
    if "event" not in c: return (1.2, .6)
    hit = c["event"][1]
    return (1.2, .5) if f <= 4 or f >= 62 else (10, 5) if f == hit else (.45, .12) if f < hit else (1.6, .5) if f < hit + 3 else (.35, .05) if f < 37 else (.03, .0)
def hold_bat(B, c, t):
    """Both gloves on the handle, by grip.py; the right one may come off (`left` = 1)."""
    one = np.interp(t, *zip(*c.get("left", [(0, 0)]))); w = one[:, None]; mid = (B.p("hand_L") * (1 + w) + B.p("hand_R") * (1 - w)) / 2; old = {s: B.r(f"hand_{s}").copy() for s in "LR"}; loose = {s: B.p(f"hand_{s}").copy() for s in "LR"}
    mid = mid + sum(mv(old[s] @ HAND[s], np.array([0, .06, .03])) for s in "LR") / 2
    keys = [(*k[:3], pull(c, k[0], k)) for k in c["bat"]]; ch = B.p("chest"); legs = []
    for s in "LR": legs += [(B.p(f"thigh_{s}").copy(), B.p(f"shin_{s}").copy(), .085), (B.p(f"shin_{s}").copy(), B.p(f"foot_{s}").copy(), .085)]
    sh = {s: B.p(f"upperarm_{s}").copy() for s in "LR"}; el = {s: unit(B.p(f"forearm_{s}") - sh[s]) for s in "LR"}
    # The shoulder girdle follows the hands a little.
    reach = .018 if c["name"] in POSTURE else .05
    for s in "LR":
        v = mid - sh[s]; L = np.linalg.norm(v, axis=-1, keepdims=True); sh[s] += v / L * np.clip(L - .47, 0, reach) * (1 if s == "L" else 1 - w)
        sh[s] = np.stack([gaussian_filter1d(sh[s][:, i], 1.5 * B.fps / 30) for i in range(3)], -1)
    g = grip.solve(
        t, B.fps, sh, FR["L"]["l"][:2], el, mid, keys, one, (ch, B.r("chest")),
        B.p("head") + mv(B.r("head"), np.array([0, .10, .01])), legs, c.get("floor", .012),
        say=c["name"], resting=c.get("resting", False), hold=c.get("hold", 1),
    )
    for s in "LR":
        free = w if s == "R" else 0 * w; B.P[:, BI[f"clavicle_{s}"]] += sh[s] - B.p(f"upperarm_{s}")
        at = g["wrist"][s] * (1 - free) + loose[s] * free; up = unit(g["elbow"][s] - sh[s]) * (1 - free) + el[s] * free
        arm(B, s, at, up, None, None, exact=True); B.set(f"hand_{s}", slerp(g["hand"][s] @ HAND[s].T, old[s], free[:, 0]), B.p(f"hand_{s}"))
    B.fixed["socket_bat"] = True; B.P[:, BI["socket_bat"]] = g["top"]; B.R[:, BI["socket_bat"]] = g["bat"]
def carry(B, c):
    """One-handed: the bat rides in the left fist, and the wrist steers it towards where it is aimed."""
    R = B.r("hand_L") @ HAND["L"]; tl = c.get("tilt", 0); ax_ = unit(-R[:, :, 0] * (1 - tl) + R[:, :, 1] * tl)
    if "aim" in c:
        *d, w = c["aim"]; to = unit(ax_ * (1 - w) + unit(np.array(d, float)) * w); turn = np.cross(ax_, to); s = np.linalg.norm(turn, axis=-1, keepdims=True); by = np.arctan2(s, (ax_ * to).sum(-1, keepdims=True)); by = np.minimum(by, np.radians(70))
        M = Q.from_rotvec(turn / np.maximum(s, 1e-9) * by).as_matrix(); ax_ = mv(M, ax_); R = M @ R; B.set("hand_L", M @ B.r("hand_L"), B.p("hand_L"))
    B.P[:, BI["socket_bat"]] = B.p("hand_L") + mv(R, np.array([0, .102, .036])) - ax_ * c.get("choke", .07); B.R[:, BI["socket_bat"]] = fr(ax_, R[:, :, 2]); B.fixed["socket_bat"] = True
def finger_poses(c, ts):
    """Local rotation of each finger bone over time, from the clip's list of hand shapes."""
    out = {}; rows = c.get("fingers", [(0, "relaxed", "relaxed")])
    for h, s in enumerate("LR"):
        for r0, r1 in zip(rows, rows[1:] + [rows[-1]]):
            m = (ts >= r0[0]) | (r0 is rows[0]); w = ease((ts - r0[0]) / max(r1[0] - r0[0], 1e-6)) if r1 is not r0 else np.zeros(len(ts)); a, b = fingers(r0[1 + h], s), fingers(r1[1 + h], s)
            for bone in a: out.setdefault(bone, np.zeros((len(ts), 3, 3)))[m] = slerp(np.tile(a[bone], (len(ts), 1, 1)), np.tile(b[bone], (len(ts), 1, 1)), w)[m]
    return out
def gather(B, name, c, t):
    """Shape the gather before checking the skinned arms against the clothes.
    Keep the hand orientation as the elbow folds. All times here are relative
    to the grab, in seconds, regardless of the output sampling rate.
    """
    dt = (t - c["event"][1]) / 30
    pocket = rest("socket_ball") - rest("hand_R")
    if name in field.DIVES:
        field.secure(B, name, dt)
    elif name in ("pickup_still", "pickup_run", "slide_stop"):
        # Sweep the ball off the surface and back towards the throwing side.
        # A sliding player's shoulder stays low as the rest of the body lands.
        slide = name == "slide_stop"
        lift = ease(dt / (.25 if slide else .34))
        floor = .048 + (.09 if slide else .27) * lift
        ball = B.p("hand_R") + mv(B.r("hand_R"), pocket)
        # Smooth the entry and exit of the height constraint, not the impact.
        rise = floor - ball[:, 1]
        delta = np.zeros_like(ball)
        delta[:, 1] = .5 * (rise + np.hypot(rise, .016))
        pull = lift * (1 - ease((dt - .28) / .32))
        delta[:, 2] = -.07 * pull
        delta[:, 0] = (.06 if name == "pickup_run" else -.035) * pull
        if name == "pickup_still":
            # Draw both hands up between the knees before moving them
            # back. Folding the elbows out here would hit the trousers.
            centre = ease((dt + .28) / .32) * (1 - ease((dt - .34) / .4))
            delta[:, 0] = .085 * centre
            delta[:, 2] = .035 * centre
            for side, sign in (("R", 1), ("L", -1)):
                pole = centre[:, None] * [sign * .043, 0, -.16]
                bend(B, B.R, B.P, side, B.p("hand_" + side) + delta, out=pole, hand=True)
        else:
            bend(B, B.R, B.P, "R", B.p("hand_R") + delta, hand=True)
    elif name in ("catch_low", "catch_high", "catch_run", "keep_take"):
        # Cushion the ball into the chest. Resist the original hands drifting
        # apart as the runner takes another stride, then allow the transfer.
        high = name == "catch_high"
        give = field.cushion(dt)
        hold = ease((dt + .11) / .11) * (1 - ease((dt - .26) / .22))
        palms = [B.p("hand_" + s) + mv(B.r("hand_" + s) @ HAND[s],
                 np.array([0, .11, .045])) for s in "LR"]
        centre = (palms[0] + palms[1]) * .5
        travel = unit(B.p("chest") - centre) * give[:, None] * (1.1 if high else .85)
        for side, palm, sign in zip("LR", palms, (1, -1)):
            offset = B.r("chest")[:, :, 0] * (sign * .032)
            delta = travel + (centre + offset - palm) * hold[:, None]
            bend(B, B.R, B.P, side, B.p("hand_" + side) + delta, hand=True)


def finish(name, c):
    B = body(name, c); t = np.arange(B.n) / B.fps * 30 - B.cut[0] * 30 / B.fps; digits = finger_poses(c, t)
    if name.startswith("ump_"): umpire.hold(B, name, t)
    if name in clap.CLAPS: clap.hands(B, name, t)
    if "event" in c:
        field.apply(B, name, (t - c["event"][1]) / 30)
        if c["event"][0] == "grab": gather(B, name, c, t)
    if "bat" in c: hold_bat(B, c, t); moved = clear_bat(B, digits, np.interp(t, *zip(*c.get("left", [(0, 0)]))))
    else: moved = clear(B, digits, touch=bool(c.get("touch")))
    if moved > .003: print(f"   {name}: hands moved {moved * 100:.1f} cm clear of the clothes")
    if c.get("carry"): carry(B, c)
    lo, hi = B.cut; R, P = B.R[lo:hi], B.P[lo:hi]; n = len(R); info = dict(loop=bool(c.get("loop")), events={})
    if name in field.DIVES:
        field.dive_travel(P, B.fps)
    def heading():
        f = R[:, 0] @ np.array([0, 0, 1.0]); return gaussian_filter1d(np.unwrap(np.arctan2(f[:, 0], f[:, 2])), 1.5)
    if c.get("unyaw"):  # the travel and the turn both count from where the clip faces first
        U = Q.from_rotvec([0, -heading()[0], 0]).as_matrix(); R, P = U @ R, P @ U.T
    # Fingers.
    local = np.einsum("tbji,tbjk->tbik", R[:, [max(p, 0) for p in BP]], R); local[:, 0] = R[:, 0]; off = np.einsum("tbji,tbj->tbi", R[:, [max(p, 0) for p in BP]], P - P[:, [max(p, 0) for p in BP]]); off[:, 0] = P[:, 0]
    keep = {i for i, b in enumerate(BN) if b in ("hips",)} | ({BI["socket_bat"]} if B.fixed.get("socket_bat") else set())
    for i in range(1, len(BN)):
        if i not in keep: off[:, i] = REST[i] - REST[BP[i]]
    if "bat" in c:
        for s in "LR": i = BI[f"clavicle_{s}"]; j = BP[i]; off[:, i] = np.einsum("tji,tj->ti", R[:, j], P[:, i] - P[:, j]); keep.add(i)
    if not B.fixed.get("socket_bat"): local[:, BI["socket_bat"]] = np.eye(3)
    for bone, m in digits.items(): local[:, BI[bone]] = m[lo:hi]
    unyaw = c.get("unyaw")
    if unyaw:
        y = heading(); U = Q.from_rotvec(np.outer(-y, [0, 1.0, 0])).as_matrix(); local[:, 0] = U @ local[:, 0]
        info["rootRotation"] = [[round(i / B.fps, 5), round(float(v), 5)] for i, v in enumerate(y)]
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
            palm = lambda: q[BI["hand_R"]] + r[BI["hand_R"]] @ HAND["R"] @ np.array([0, .085, .018])
            info[ev + "Point"] = [round(float(v), 5) for v in (palm() if "pair" in c else k("socket_bat", (0, c.get("sweet", .69), .018)) if ev == "contact" else k("socket_bat", (0, .86, 0)) if ev == "ground" else cup() if c.get("cup") else ball())]
    if "pair" in c:
        x, _, z = info["touchPoint"]
        info["pair"] = [round(2 * x, 3), round(2 * z, 3), 180] if c["pair"] == "meet" else list(c["pair"])
    info["duration"] = round((n - 1) / B.fps, 5); info["fps"] = B.fps
    if "bat" in c: refine(name, local, off, info)
    if name in field.DIVES: field.land(local, off, info)
    return local, off, sorted(keep), info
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
            if i < 2 or j > n - 2 or abs(j - i - m) > 2 * fps / 30: continue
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
def glb(clips, path, base=None):
    """`base` is an earlier file whose other clips are carried over untouched."""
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
    if base:
        n = struct.unpack("<I", base[12:16])[0]; O = json.loads(base[20:20 + n]); old = base[28 + n:]
        @lru_cache(None)  # the channels of a clip share their times
        def carry_over(i):
            d = O["accessors"][i]; v = O["bufferViews"][d["bufferView"]]; o = v.get("byteOffset", 0); J["bufferViews"].append(dict(buffer=0, byteOffset=len(bin_), byteLength=v["byteLength"])); bin_.extend(old[o:o + v["byteLength"]]); J["accessors"].append(dict(d, bufferView=len(J["bufferViews"]) - 1)); return len(J["accessors"]) - 1
        J["animations"] = [dict(a, samplers=[dict(q, input=carry_over(q["input"]), output=carry_over(q["output"])) for q in a["samplers"]]) for a in O["animations"] if a["name"] not in clips] + J["animations"]
    while len(bin_) % 4: bin_.append(0)
    J["buffers"] = [dict(byteLength=len(bin_))]; js = json.dumps(J, separators=(",", ":")).encode(); js += b" " * (-len(js) % 4)
    pathlib.Path(path).write_bytes(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(bin_)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(bin_), 0x004E4942) + bytes(bin_))
if __name__ == "__main__":
    only = [a for a in sys.argv[1:] if a != "--keep"]; done = {}  # --keep: leave the clips not named here as they were baked
    for w in [w for w in only if "@" in w]:  # drive_cover@2: look at sample 2 as drive_cover_s2
        n_, k_ = w.split("@"); CLIPS[f"{n_}_s{k_}"] = dict(CLIPS[n_], src=CLIPS[n_].get("src", n_), pick=int(k_)); only.append(f"{n_}_s{k_}")
    todo = [(name, dict(c, name=name)) for name, c in CLIPS.items() if (not only or name in only) and (RAW / f"{c.get('src', name)}.npz").exists()]
    reactions.prepare(name for name, _ in todo)
    with Pool(min(10, os.cpu_count() or 1)) as pool: made = pool.starmap(finish, todo, chunksize=1)
    for (name, _), clip in zip(todo, made):
        done[name] = clip; i = clip[3]; print(name, i["duration"], i.get("speed", ""), {k: v for k, v in i.items() if k.endswith("Point")}, flush=True)
    # A filtered stroke bake also needs the resting grip as a reference.
    idle = done.get("bat_idle")
    if idle is None and any("contact" in clip[3]["events"] for clip in done.values()):
        idle = finish("bat_idle", dict(CLIPS["bat_idle"], name="bat_idle"))
    if idle is not None:
        recovery.recover(done, idle)
    shoulder.settle_all(done)
    keep = "--keep" in sys.argv; info = {k: v for k, v in json.loads((OUT / "anims.json").read_text()).items() if k not in done} if keep else {}
    glb(done, OUT / "anims.glb", (OUT / "anims.glb").read_bytes() if keep else None)
    info |= {k: {a: b for a, b in v[3].items() if a != "fps"} for k, v in done.items()}; (OUT / "anims.json").write_text(json.dumps(info, separators=(",", ":")))
    print(len(done), "clips", round((OUT / "anims.glb").stat().st_size / 1e6, 2), "MB; missing", [k for k in CLIPS if k not in done])
