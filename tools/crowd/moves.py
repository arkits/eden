"""What the crowd does: loops for the spectators, written as public/models/crowd/moves.bin + moves.json.
Seated loops are built here from the rig; standing ones are captured motion, trimmed to loop.
The last four are for the crew, substitutes and ball kids beyond the rope (src/render/sidelines.ts).
The origin is the middle of the seat, facing +Z, with the step SEAT metres below. Run: python tools/crowd/moves.py"""
import sys, json, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "players/motion"))
import retarget as rt
from rigmath import *
from score import CLIPS as SCORE
ROOT = pathlib.Path(__file__).resolve().parents[2]; FPS = 15; SEAT = .43
BONES = ["hips", "spine", "spine2", "chest", "neck", "head"] + [f"{b}_{s}" for s in "LR" for b in ("clavicle", "upperarm", "forearm", "hand", "thigh", "shin", "foot")]
CLIPS = {}; SCARF = {}
X, Y, Z = np.eye(3)
def rot(ax, deg): return Q.from_rotvec(np.outer(np.radians(deg), ax)).as_matrix()
class Wave:
    """Smooth noise which repeats exactly after n frames."""
    def __init__(s, n, seed): s.p = np.arange(n) / n * 2 * np.pi; s.r = np.random.default_rng(seed)
    def __call__(s, amp, ks=(1, 2, 3)): return amp * sum(np.sin(s.p * k + s.r.uniform(0, 6.28)) / k ** .7 for k in ks) / 1.6
def track(p, keys, wrap=True):
    """Eased values through (phase, value) keys, round the loop."""
    k = [(a % 1, np.atleast_1d(np.array(v, float))) for a, v in keys]; k = sorted(k, key=lambda q: q[0]); ts = np.array([q[0] for q in k]); vs = np.stack([q[1] for q in k]); ts = np.concatenate([[ts[-1] - 1], ts, [ts[0] + 1]]); vs = np.concatenate([vs[-1:], vs, vs[:1]])
    i = np.clip(np.searchsorted(ts, p, "right") - 1, 0, len(ts) - 2); u = ease((p - ts[i]) / np.maximum(ts[i + 1] - ts[i], 1e-6))[:, None]; return vs[i] * (1 - u) + vs[i + 1] * u
def hand(fingers, palm, s): f = unit(fingers); return np.stack([np.cross(f, unit(palm - (palm * f).sum(-1, keepdims=True) * f)), f, unit(palm - (palm * f).sum(-1, keepdims=True) * f)], -1) @ HAND[s].T
def act(name, secs, build, stand=False, seed=0):
    n = int(secs * FPS); w = Wave(n, seed or len(CLIPS) + 3); p = np.arange(n) / n; d = dict(lean=0, yaw=0, roll=0, slump=0, nod=0, look=0, tilt=0, hop=0, sway=0, knees=.10, feet=0.0, shrug=0, floor=SEAT, reach=.40); d.update(build(p, w, n)); v = {k: np.broadcast_to(np.asarray(a, float), (n,)) if not isinstance(a, (dict, tuple)) else a for k, a in d.items()}
    B = rt.Body(n); o = np.zeros(n); lean = v["lean"] + w(.6)
    if stand: hips = np.stack([v["sway"], .93 - SEAT + v["hop"] - np.abs(v["lean"]) * .001, o + .27 - v["lean"] * .002], -1); R0 = rot(Y, v["yaw"] * .35) @ rot(X, v["lean"] * .3)
    else: hips = np.stack([v["sway"], o + .105 + v["hop"], o + .0], -1); R0 = rot(Y, v["yaw"] * .25) @ rot(X, lean * .35 - 6) @ rot(Z, v["roll"] * .3)
    B.set("hips", R0, hips)
    for b, k in (("spine", .5), ("spine2", .75), ("chest", 1)): B.set(b, rot(Y, v["yaw"] * (.25 + .75 * k)) @ rot(X, lean * (.35 + .65 * k) + v["slump"] * k) @ rot(Z, v["roll"] * k))
    B.set("neck", rot(Y, v["yaw"] * .8 + v["look"] * .45) @ rot(X, (lean + v["slump"]) * .55 + v["nod"] * .45) @ rot(Z, v["tilt"] * .5)); B.set("head", rot(Y, v["yaw"] * .7 + v["look"]) @ rot(X, lean * .12 + v["nod"]) @ rot(Z, v["tilt"] + w(1.2)))
    ch, cp = B.r("chest"), B.p("chest")
    for s, k in (("L", 1), ("R", -1)):
        B.set(f"clavicle_{s}", ch @ rot(Z, k * v["shrug"])); f = rt.FR[s]
        if stand: a = np.stack([o + k * (.13 + v["feet"]), o - SEAT + .105, o + .27 + k * .03], -1); pole = hips + [k * .25, -.4, 1.2]
        else: a = np.stack([o + k * v["knees"] * 1.15, .105 - v["floor"], v["reach"] + k * .05], -1); pole = hips + [k * v["knees"][0] * 2.2, .5, .9]
        B.set(f"thigh_{s}"); h = B.p(f"thigh_{s}"); kn, an = two_bone(h, a, pole, *f["l"][2:]); bend = np.cross(unit(kn - h), unit(an - kn)); hinge = unit(bend)
        B.set(f"thigh_{s}", yn(kn - h, hinge) @ f["th"].T); B.set(f"shin_{s}", yn(an - kn, hinge) @ f["sh"].T, kn); B.set(f"foot_{s}", np.tile(ry(k * 9), (n, 1, 1)), an)
        at, fingers, palm, elbow, space = v[s]
        tup = lambda q: np.broadcast_to(np.asarray(q, float), (n, 3)); at, fingers, palm, elbow = map(tup, (at, fingers, palm, elbow))
        if space == "chest": at, fingers, palm, elbow = cp + mv(ch, at), mv(ch, fingers), mv(ch, palm), mv(ch, elbow)
        B.set(f"upperarm_{s}"); sh = B.p(f"upperarm_{s}"); far = at - sh; L = np.linalg.norm(far, axis=-1, keepdims=True); at = sh + far * np.minimum(1, (sum(f["l"][:2]) - .012) / L)
        el, wr = two_bone(sh, at, sh + elbow, *f["l"][:2]); d_, e_ = unit(el - sh), unit(wr - el); hin = unit(np.cross(d_, e_)); B.set(f"upperarm_{s}", yn(d_, hin) @ f["up"].T); B.set(f"forearm_{s}", yn(e_, hin) @ f["fo"].T, el); B.set(f"hand_{s}", hand(fingers, palm, s), wr)
    CLIPS[name] = (B.R, B.P, stand)
    if name == "stand_scarf": SCARF.update({s: hand(v[s][1], v[s][2], s).reshape(3, 3) if np.ndim(v[s][1]) == 1 else None for s in "LR"})
def both(at, fingers, palm, elbow, space="chest"):
    f = np.array([-1, 1, 1.0]); return dict(L=(at, fingers, palm, elbow, space), R=tuple(np.asarray(q, float) * f for q in (at, fingers, palm, elbow)) + (space,))
A = lambda *q: np.stack(np.broadcast_arrays(*[np.asarray(x, float) for x in q]), -1)
# --- Seated -------------------------------------------------------------------------------------------------------
def sit_idle(p, w, n):
    y = w(.008); return dict(lean=4 + w(1.5), look=w(16, (1, 2)), nod=6 + w(4), yaw=w(3), knees=.15, L=(A(.15 + w(.01), .13 + y, .37 + w(.01)), (-.25, -.25, .9), (0, -1, -.2), (.7, -.5, -.3), "w"), R=(A(-.16 + w(.01), .13 + y, .36), (.25, -.25, .9), (0, -1, -.2), (-.7, -.5, -.3), "w"))
def sit_lean(p, w, n):
    return dict(lean=30 + w(2.5), slump=6, look=w(14, (1, 2)), nod=2 + w(4), yaw=w(3), knees=.20, L=(A(.035 + w(.006), .16, .52 + w(.01)), (-.5, -.35, .75), (-.6, 0, -.4), (.8, -.2, .1), "w"), R=(A(-.035 + w(.006), .165, .50 + w(.01)), (.5, -.25, .75), (.6, 0, -.4), (-.8, -.2, .1), "w"))
def sit_fold(p, w, n):
    return dict(lean=-3 + w(1.2), look=w(18, (1, 2)), nod=4 + w(3), yaw=w(4), knees=.17, L=((-.10, -.05, .22), (-1, .12, .05), (0, .1, -1), (.7, -.7, .1), "chest"), R=((.09, -.09, .245), (1, .15, -.1), (0, .1, -1), (-.7, -.7, .1), "chest")) 
def sit_talk(p, w, n):
    g = track(p, [(0, (0,)), (.12, (1,)), (.3, (.55,)), (.42, (1,)), (.62, (.1,)), (.8, (0,))])[:, 0]; return dict(lean=6 + g * 4, yaw=14 + g * 6, look=26 + w(6), nod=2 + w(5, (2, 4)), knees=.16, L=(A(.15, .13, .37), (-.2, -.2, .9), (0, -1, -.2), (.7, -.5, -.3), "w"), R=(A(-.20 + .05 * g + w(.02, (2, 3)), .13 + .33 * g, .36 + .05 * g), A(.5, .35 * g - .2, .8), A(.6, .2 + .5 * g, -.6), (-.6, -.8, -.2), "w"))
def sit_point(p, w, n):
    g = track(p, [(0, (0,)), (.14, (1,)), (.55, (1,)), (.74, (0,))])[:, 0]; return dict(lean=6 + 12 * g, look=-8 + 12 * g + w(4), nod=2, yaw=8 * g, knees=.16, L=(A(.15, .13, .37), (-.2, -.2, .9), (0, -1, -.2), (.7, -.5, -.3), "w"), R=(A(-.17 - .02 * g, .13 + .46 * g + w(.012), .36 + .28 * g), A(.2 - .2 * g, .1 * g - .2, 1), A(.3 * g, -1, -.2), (-.6, -.8, -.2), "w"))
def clap(p, beats, wide): return .5 - .5 * np.cos(p * beats * 2 * np.pi), np.abs(np.sin(p * beats * np.pi)) ** .7 * wide + .018
def sit_clap(p, w, n):
    _, g = clap(p, 8, .13); y = w(.02); return dict(lean=7 + w(2), look=w(10), nod=3 + w(3), knees=.15, L=(A(.02 + g * .9, -.08 + y + g * .15, .30), (-.15, .6, .8), A(-1, .1, -.1), (.8, -.7, 0), "chest"), R=(A(-.02 - g, -.09 + y - g * .1, .295), (.15, .55, .8), A(1, .1, -.1), (-.8, -.7, 0), "chest"))
def sit_cheer(p, w, n):
    b = np.abs(np.sin(p * 5 * np.pi)); r = A(.30 + w(.05), .60 + .10 * b, .12 + w(.05)); l = A(-.28 + w(.05), .56 + .12 * np.roll(b, 2), .14 + w(.05)); return dict(lean=-2 + 4 * b, look=w(12), nod=-6 + w(4), shrug=9, hop=.03 * b, knees=.16, L=(r, A(.15, 1, .1), (0, .1, 1), (.9, .1, -.2), "chest"), R=(l, A(-.15, 1, .1), (0, .1, 1), (-.9, .1, -.2), "chest"))
def sit_phone(p, w, n):
    return dict(lean=3 + w(1.2), yaw=w(5, (1,)), look=w(3), nod=2, knees=.14, R=(A(-.05 + w(.008), .17 + w(.012), .40), (0, .9, .25), (0, -.1, 1), (-.8, -.8, .1), "chest"), L=(A(.08, .12, .37), (-.5, .7, .3), (-.5, 0, .8), (.8, -.8, .1), "chest"))
def sit_drink(p, w, n):
    g = track(p, [(0, (0,)), (.2, (1,)), (.42, (1,)), (.62, (0,))])[:, 0]; return dict(lean=4 - 5 * g, nod=5 - 16 * g, look=w(8) * (1 - g), knees=.16, L=(A(.15, .13, .37), (-.2, -.2, .9), (0, -1, -.2), (.7, -.5, -.3), "w"), R=(A(-.17 + .14 * g, .17 + .39 * g, .34 - .12 * g), A(.6, .5, .6 - .8 * g), A(.7, 0, .2), (-.8, -.5, 0), "w"))
def sit_head(p, w, n):
    return dict(lean=12 + w(2), slump=8, nod=16 + w(3), look=w(5), knees=.17, **both((.105, .36, .06), (-.55, .75, -.3), (-.8, -.35, -.4), (.95, .1, .35)))
# --- Standing: props and beats ------------------------------------------------------------------------------------
def stand_idle(p, w, n):
    return dict(lean=2 + w(1), look=w(18, (1, 2)), nod=5 + w(3), sway=w(.02, (1,)), roll=w(1.5, (1,)), L=((-.08, -.07, .20), (-1, .1, .05), (0, .1, -1), (.7, -.7, .1), "chest"), R=((.09, -.10, .225), (1, .12, -.1), (0, .1, -1), (-.7, -.7, .1), "chest"))
def stand_clap(p, w, n):
    _, g = clap(p, 7, .16); b = np.abs(np.sin(p * 7 * np.pi)); return dict(lean=1 + w(2), look=w(8), nod=-3, shrug=8, sway=w(.025, (1,)), hop=-.02 * b, L=(A(.02 + g * .9, .42 + w(.02), .24), (-.1, .95, .25), (-1, .1, 0), (.95, .1, 0), "chest"), R=(A(-.02 - g, .41, .235), (.1, .95, .25), (1, .1, 0), (-.95, .1, 0), "chest"))
def stand_flag(p, w, n):
    a = np.sin(p * 4 * np.pi); c = np.cos(p * 4 * np.pi); return dict(lean=w(2), yaw=a * 7, roll=-a * 5, look=w(6) - a * 5, nod=-7, shrug=9, sway=a * .03, L=(A(.25, -.18 + w(.02), .22), (-.3, .3, .9), (-.9, 0, .2), (.8, -.6, -.3), "chest"), R=(A(-.20 + a * .24, .52 - .06 * a * a, .16 + .05 * c), A(-.35, .2, .95), A(.9, .3 - a * .3, .2), (-.9, .2, 0), "chest"))
def stand_card(p, w, n):
    b = np.abs(np.sin(p * 6 * np.pi)); return dict(lean=w(2), look=w(8), nod=-5, shrug=9, hop=.05 * b - .02, sway=w(.02), roll=w(3), L=(A(.24 + w(.03), .50 + .1 * np.roll(b, 3), .12), (.1, 1, .1), (0, 0, 1), (.9, .1, 0), "chest"), R=(A(-.17 + w(.03, (1, 2)), .52 + .05 * b, .13), A(w(.10), .15, 1), A(1, 0, w(.1)), (-.9, .2, 0), "chest"))
def stand_horn(p, w, n):
    b = np.maximum(np.sin(p * 4 * np.pi), 0); return dict(lean=-4 + 6 * b, look=0, nod=-10 + 4 * b, hop=-.02 * b, L=(A(.26, -.28, .06), (-.2, -.8, .5), (-.9, 0, 0), (.8, -.6, -.3), "chest"), R=(A(-.10, .20, .27), A(1, .1, .1), A(.05, 1, -.35), (-.9, -.3, .1), "chest"))
def stand_scarf(p, w, n):
    a = np.sin(p * 2 * np.pi); f = np.array([-1, 1, 1.0]); at = np.array([.524, .50, .10]); return dict(lean=w(1), roll=a * 6, sway=a * .05, look=-a * 4, nod=-5, shrug=9, L=(A(.524, .50, .10), (.30, .9, .1), (-.2, 0, 1), (.9, -.1, -.1), "chest"), R=(A(-.524, .50, .10), (-.30, .9, .1), (.2, 0, 1), (-.9, -.1, -.1), "chest"))
def stand_wave(p, w, n):
    b = np.abs(np.sin(p * 6 * np.pi)); return dict(lean=w(3), roll=w(5), look=w(12), nod=-6, shrug=9, hop=.10 * b - .03, sway=w(.03), L=(A(.30 + w(.09), .50 + .06 * b, .10 + w(.05)), A(.2, 1, .05), (0, 0, 1), (.9, .2, -.1), "chest"), R=(A(-.30 + w(.09), .52 + .06 * b, .12 + w(.05)), A(-.2, 1, .05), (0, 0, 1), (-.9, .2, -.1), "chest"))
for f, s in ((sit_idle, 6), (sit_lean, 6), (sit_fold, 6), (sit_talk, 4), (sit_point, 4), (sit_clap, 2.4), (sit_cheer, 2), (sit_phone, 5), (sit_drink, 5), (sit_head, 4)): act(f.__name__, s, f)
for f, s in ((stand_idle, 5), (stand_clap, 2.4), (stand_wave, 2), (stand_flag, 1.8), (stand_card, 2.2), (stand_horn, 2.4), (stand_scarf, 2.6)): act(f.__name__, s, f, True)
# --- Standing: captured -------------------------------------------------------------------------------------------
def captured(name, src, lo, hi, tail=.35):
    """Frames lo..hi (30 fps) of a clip, with its end run into the moments before its start."""
    c = {k: v for k, v in SCORE[src].items() if k not in ("bat", "loop", "carry")}; B = rt.body(c.get("src", src), dict(c, name=src)); k = B.fps // FPS; a, b = lo * B.fps // 30, hi * B.fps // 30; m = int(tail * B.fps) // k; fr_ = np.arange(a - m * k, b, k); fr_ = np.clip(fr_, 0, B.n - 1); R, P = B.R[fr_].copy(), B.P[fr_].copy()
    f = R[:, 0] @ Z; y = np.arctan2(f[:, 0].mean(), f[:, 2].mean()); U = ry(-np.degrees(y)); R = U @ R; P = P @ U.T; q = ease(np.arange(1, m + 1) / (m + 1)); n = len(R) - m
    P[:, :, [0, 2]] -= np.linspace(P[m, 0], P[-1, 0], len(P))[:, None, [0, 2]]; h = P[:, 0].copy()
    R[n:] = slerp(R[n:], R[:m], np.tile(q[:, None], (1, R.shape[1]))); h[n:] = h[n:] * (1 - q[:, None]) + h[:m] * q[:, None]; R, h = R[m:], h[m:]
    V = rt.Body(n); V.R = R; V.set("hips", R[:, 0], h + [0, -SEAT, .27])
    for i in range(1, len(BN)): V.P[:, i] = V.P[:, BP[i]] + mv(R[:, BP[i]], REST[i] - REST[BP[i]])
    CLIPS[name] = (V.R, V.P, True)
captured("stand_roar", "celebrate_roar", 14, 70); captured("stand_fist", "celebrate_fist", 20, 74); captured("stand_jump", "celebrate_jump", 14, 62); captured("stand_applaud", "clap", 30, 84); captured("stand_head", "hands_on_head", 40, 110)
# --- Working beyond the rope ---------------------------------------------------------------------------------------
def ground_sit(p, w, n):  # on the grass, arms round the knees
    return dict(floor=0, reach=.45, lean=24 + w(2), slump=7, look=w(26, (1, 2)), nod=-14 + w(4), yaw=w(4), knees=.10, L=(A(.015 + w(.005), .34, .50), (-.95, -.15, .1), (-.1, .1, -1), (.8, -.3, .1), "w"), R=(A(-.015 + w(.005), .30, .52), (.95, -.1, .1), (.1, .1, -1), (-.8, -.3, .1), "w"))
def sit_shoot(p, w, n):  # one eye to a long lens on a monopod
    return dict(lean=17 + w(.8), yaw=w(3, (1,)), look=0, nod=-9, knees=.22, L=(A(.0, .69 + w(.004), .56), (-.35, .15, .9), (-.2, 1, 0), (.55, -.9, .1), "w"), R=(A(-.115, .74 + w(.004), .33), (.45, .4, .8), (.9, .1, .1), (-.75, -.7, 0), "w"))
def stand_operate(p, w, n):  # hands on the pan bars, eye on the viewfinder
    t = w(.012, (1, 2)); return dict(lean=5 + w(.6), look=w(2), nod=9 + w(1), sway=t, knees=.1, L=(A(.22 + t, .85, .47), (-.25, -.1, .95), (0, -1, 0), (.6, -.8, -.2), "w"), R=(A(-.22 + t, .85, .47), (.25, -.1, .95), (0, -1, 0), (-.6, -.8, -.2), "w"))
def stand_easy(p, w, n):  # hands folded low in front, watching
    return dict(lean=w(1), look=w(32, (1, 2)), nod=3 + w(3), sway=w(.018, (1,)), roll=w(1.2, (1,)), feet=.02, L=((.03, -.36, .19), (-.75, -.6, .15), (-.1, .1, -1), (.7, -.6, -.3), "chest"), R=((-.02, -.37, .215), (.75, -.6, .15), (.1, .1, -1), (-.7, -.6, -.3), "chest"))
for f, s in ((ground_sit, 9), (sit_shoot, 6)): act(f.__name__, s, f)
for f, s in ((stand_operate, 8), (stand_easy, 9)): act(f.__name__, s, f, True)
if __name__ == "__main__":
    ix = [BI[b] for b in BONES]; rows = []; info = []; off = np.zeros((len(ix), 3)); at = 0
    for name, (R, P, stand) in CLIPS.items():
        n = len(R); G = R[:, ix]; # skinning matrix: world rotation about the rest joint
        q = Q.from_matrix(G.reshape(-1, 3, 3)).as_quat().reshape(n, len(ix), 4); t = P[:, ix] - np.einsum("tbij,bj->tbi", G, REST[ix])
        rows.append(np.concatenate([np.round(q * 32767), np.round(t / 4 * 32767)], -1).clip(-32767, 32767).astype("<i2").reshape(n, -1)); info.append(dict(name=name, start=at, frames=n, stand=bool(stand))); at += n
        hd = P[:, BI["head"]].mean(0); print(f"{name:14s} {n:3d} head {np.round(hd, 2)} hands {np.round(P[0, BI['hand_L']], 2)} {np.round(P[0, BI['hand_R']], 2)}")
    turn = lambda m: [round(float(q), 5) for q in np.asarray(m).T.ravel()]  # column by column
    H = HAND["R"]; grips = dict(stick=turn(np.stack([H[:, 2], H[:, 0], H[:, 1]], -1)), palm=turn(H), scarfL=turn(SCARF["L"].T), scarfR=turn(SCARF["R"].T))
    out = ROOT / "public/models/crowd"; a = np.concatenate(rows); (out / "moves.bin").write_bytes(a.tobytes()); (out / "moves.json").write_text(json.dumps(dict(fps=FPS, seat=SEAT, grips=grips, bones=BONES, frames=at, clips=info), separators=(",", ":"))); print(at, "frames", a.nbytes // 1024, "KB")
