"""Cricket actions. Real poses (poses.npz, fitted to photographs) are placed on the clock, adjusted
where a stroke needs it, and the motion model moves the body between them."""
import sys, time, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from lib import *

FEET = ("LeftFoot", "LeftToeBase", "RightFoot", "RightToeBase")
def aa(v):
    a = torch.sqrt((v * v).sum(-1, keepdim=True) + 1e-12)[..., None]; x, y, z = v.unbind(-1); o = torch.zeros_like(x)
    K = torch.stack([o, -z, y, z, o, -x, -y, x, o], -1).reshape(*v.shape[:-1], 3, 3)
    return torch.eye(3) + torch.sin(a) / a * K + (1 - torch.cos(a)) / (a * a) * (K @ K)
STIFF = np.full(30, .6); 
for n, v in dict(Hips=.5, LeftShoulder=1.2, RightShoulder=1.2, LeftArm=.02, RightArm=.02, LeftForeArm=.03, RightForeArm=.03, LeftHand=1, RightHand=1, LeftLeg=.02, RightLeg=.02, LeftShin=.02, RightShin=.02, LeftFoot=.2, RightFoot=.2, Neck1=3, Neck2=3, Head=3).items(): STIFF[I[n]] = v
def edit(p, hips=None, free=(), it=260, **to):
    """Pull joints to new places and let the rest of the body follow. Feet stay put unless named."""
    L0 = torch.tensor(p[0], dtype=torch.float32); r0 = torch.tensor(p[1], dtype=torch.float32)
    G0, X0 = [torch.tensor(a) for a in fk(*p)]; T = {}
    for f in FEET:
        if f not in free and f not in to: T[f] = X0[I[f]]
    for a in ("Left", "Right"):
        if a + "Foot" in to:
            d = torch.tensor(to[a + "Foot"], dtype=torch.float32) - X0[I[a + "Foot"]]; T[a + "ToeBase"] = X0[I[a + "ToeBase"]] + d
    T.update({k: torch.tensor(v, dtype=torch.float32) for k, v in to.items()})
    ix = [I[k] for k in T]; tg = torch.stack(list(T.values()))
    d = (torch.randn(30, 3, generator=torch.Generator().manual_seed(1)) * .001).requires_grad_(); r = r0.clone().requires_grad_()
    o = torch.optim.Adam([{"params": [d], "lr": .03}, {"params": [r], "lr": .012}]); w = torch.tensor(STIFF, dtype=torch.float32)[:, None]
    for i in range(it):
        o.zero_grad(); L = L0 @ aa(d); _, X, _ = S.fk(L[None], r[None]); X = X[0]
        loss = 60 * ((X[ix] - tg) ** 2).sum() + (w * d * d).sum() + ((40 * (r - torch.tensor(hips, dtype=torch.float32)) ** 2).sum() if hips is not None else 1.5 * ((r - r0) ** 2).sum())
        for a, s in (("Left", 1), ("Right", -1)):  # elbows and knees only bend one way
            e = L[I[a + "ForeArm"]]; loss = loss + 5 * torch.relu(s * e[2, 0] * -1 + .02) ** 2
            k = L[I[a + "Shin"]]; loss = loss + 5 * torch.relu(.02 - k[2, 1]) ** 2
        loss.backward(); o.step()
    return (L0 @ aa(d.detach())).numpy().astype("f8"), r.detach().numpy().astype("f8")
def J(p, *n): X = fk(*p)[1]; return X[[I[a] for a in n]].mean(0)
def hands(p, at=None, by=None, **k):
    """Move both hands together, keeping their grip."""
    c = J(p, "LeftHand", "RightHand"); d = np.asarray(at) - c if at is not None else np.asarray(by); X = fk(*p)[1]
    return edit(p, LeftHand=X[I["LeftHand"]] + d, RightHand=X[I["RightHand"]] + d, **k)
def twist(p, deg, look=0):
    """Turn the trunk over the hips, then bring the eyes back."""
    L = p[0].copy(); g = fk(*p)[0]
    for j in ("Spine1", "Spine2", "Chest"):
        up = g[PAR[I[j]]].T @ [0, 1, 0]; L[I[j]] = ax(np.radians(deg / 3) * up) @ L[I[j]]
    g2 = fk(L, p[1])[0]; up = g2[PAR[I["Neck1"]]].T @ [0, 1, 0]
    L[I["Neck1"]] = ax(np.radians(-deg * .5 + look * .5) * up) @ L[I["Neck1"]]; L[I["Neck2"]] = ax(np.radians(-deg * .4 + look * .5) * up) @ L[I["Neck2"]]
    return L, p[1]
def turn(p, deg, about=None):
    R = Ry(np.radians(deg)).astype("f8"); c = J(p, *([about] if isinstance(about, str) else about)) * [1, 0, 1] if about else np.zeros(3)
    L = p[0].copy(); L[0] = R @ L[0]; return L, R @ (p[1] - c) + c
def move(p, x=0, y=0, z=0): return p[0], p[1] + [x, y, z]
def blend(a, b, t):
    from scipy.spatial.transform import Rotation as Q
    A, B = Q.from_matrix(a[0]), Q.from_matrix(b[0]); return (A * Q.from_rotvec((A.inv() * B).as_rotvec() * t)).as_matrix(), a[1] * (1 - t) + b[1] * t
def flip(p):
    M = np.diag([-1.0, 1, 1]); q = p[0].copy()
    for n in N: q[I[n]] = M @ p[0][I[n.replace("Left", "@").replace("Right", "Left").replace("@", "Right")]] @ M
    return q, p[1] * [-1, 1, 1]
def still(name, k=0, frame=0, yaw=0):
    """A pose taken from an already generated clip, stood on the origin."""
    d = np.load(RAW / f"{name}.npz"); n77, _ = names77(); G = d["G"][k, frame][[n77.index(a) for a in N]]; X = d["X"][k, frame]
    L = np.stack([G[i] if PAR[i] < 0 else G[PAR[i]].T @ G[i] for i in range(30)]).astype("f8"); r = X[0].astype("f8")
    h = np.arctan2(L[0][0, 2], L[0][2, 2]); L[0] = Ry(-h + np.radians(yaw)) @ L[0]; r[0] = r[2] = 0; return L, r

def sway(p, n, every, hips=(.012, -.012, .0), hand=(0, .02, 0), beats=1):
    """Small living movement about a held pose, pinned often enough that nothing else creeps in."""
    out = []
    for f in [*range(0, n - 1 - every // 2, every), n - 1]:
        a = 2 * np.pi * beats * f / (n - 1); u, v = np.sin(a), .5 - .5 * np.cos(a); X = fk(*p)[1]; h = np.array(hips) * [u, v, u]; d = h + np.array(hand) * v
        out.append((f, p if f in (0, n - 1) else edit(p, hips=p[1] + h, LeftHand=X[I["LeftHand"]] + d, RightHand=X[I["RightHand"]] + d)))
    return out
CLIPS = {}
def clip(name, n, prompt, keys, **k): CLIPS[name] = dict(n=n, prompt=prompt, keys=keys, **k)

def build():
    B = "RightToeBase"
    stance = pose("drive1"); stance = move(stance, *(-stance[1] * [1, 0, 1])); b0 = J(stance, B)
    at = lambda n, yaw=0, dx=0, dz=0: turn(pose(n, B, (b0[0] + dx, b0[2] + dz)), yaw, B)
    top = at("drive2")
    rest = still("idle", 0, 20, -18); rest = edit(rest, hips=rest[1] + [0, -.02, 0], LeftHand=(.03, .86, .27), RightHand=(-.07, .80, .30)); rest = move(rest, z=.12)
    clip("bat_stance", 90, "An athlete waits in a low crouched batting stance, side-on, hands together in front of the knees, gently swaying and tapping.", sway(stance, 90, 11, hips=(.012, -.014, .010), hand=(0, .03, 0)), samples=2)
    clip("bat_idle", 120, "A person stands relaxed holding a stick with both hands in front, looks around and shifts weight.", sway(rest, 120, 20, hips=(.022, -.004, .0), hand=(0, 0, 0)), samples=2)
    clip("bat_trigger", 26, "An athlete in a side-on batting stance lifts both hands back beside the right shoulder, loading the weight on the back leg.", [(0, stance), (6, stance), (20, top), (25, top)], cut=(5, 21), samples=2)
    SW = "A person standing side-on swings a cricket bat {}, then relaxes and stands."
    def shot(name, text, keys, end=62, **k):
        last = keys[-1][1]; c = J(last, *FEET); fin = move(rest, x=c[0], z=c[2] - .1)
        clip(name, 70, SW.format(text), [(0, top), *keys, (end, fin)], **k)
    fwd = "down through the ball, stepping forward with the left foot, and holds a high follow through"
    def drive(name, yaw, w=0):
        shot(name, fwd, [(8, at("drive3", yaw)), (12, at("drive4", yaw)), (15, at("drive5", yaw)), (24, at("drive6", yaw * .6)), (36, at("drive6", yaw * .6))])
    drive("drive_straight", -3); drive("drive_cover", -24); drive("drive_on", 13)
    def loft(name, yaw):
        hit = hands(at("drive4", yaw), by=(0, .10, .10)); hit = move(hit, y=.03)
        shot(name, "in a big lofted hit straight up through the ball, leaning back with arms extended high", [(8, at("drive3", yaw)), (12, hit), (16, at("shots5", yaw, dz=.0)), (24, hands(at("drive6", yaw * .5), by=(.05, .08, -.05))), (37, at("drive6", yaw * .5))])
    loft("loft_straight", -4); loft("loft_cover", -26)
    d = at("shots1"); shot("defend_front", "gently forward to block the ball with a straight bat, stepping forward, head over the ball, and holds still", [(8, blend(top, d, .75)), (12, d), (22, d), (32, d)])
    d = at("shots2", dx=.02, dz=-.12); shot("defend_back", "straight down to block the ball, standing tall on the back foot, and holds still", [(7, blend(top, d, .6)), (12, d), (22, d), (32, d)])
    # Square of the wicket: the arms go out to the off side, across the body.
    c = at("shots3", -24, dx=.12, dz=-.14); c = twist(c, -30); h = J(c, "LeftHand", "RightHand"); s = J(c, "LeftArm", "RightArm")
    cut = hands(c, at=(s[0] - .50, s[1] - .20, s[2] + .06)); step = blend(top, at("pull2", -10, dx=.10, dz=-.10), .8)
    after = hands(twist(at("shots3", 0, dx=.12, dz=-.14), 25), by=(.05, .18, .0)); wrap = move(at("drive6", 0, dx=.12, dz=-.14), y=-.02)
    shot("cut", "hard and flat to the side at chest height, stepping back with the right foot, arms fully extended", [(7, step), (12, cut), (16, after), (23, wrap), (34, wrap)])
    lc = hands(edit(c, hips=c[1] + [0, -.07, -.03]), at=(s[0] - .46, s[1] - .48, s[2] - .16)); la = hands(lc, by=(.06, .06, .34))
    shot("late_cut", "softly downward beside the back hip, guiding the ball behind, knees bent", [(7, blend(top, lc, .45)), (12, lc), (16, la), (25, la), (32, la)])
    def pull(name, lift):
        a, b = at("pull3", 6, dx=.05, dz=-.10), twist(at("pull4", 16, dx=.05, dz=-.10), 12); b = hands(b, by=(.04, lift, .0))
        w = twist(at("pull4", 40, dx=.05, dz=-.10), 38); w = hands(w, by=(.06, lift * .8 + .05, -.02)); e = at("pull6", 22, dx=.05, dz=-.10)
        shot(name, "across the body at chest height, pivoting on the back foot and swinging round to the left", [(5, at("pull2", 0, dx=.05, dz=-.10)), (8, a), (12, b), (15, w), (23, e), (35, e)])
    pull("pull", -.06); pull("hook", .24)
    s = at("shots4", 8); sb = hands(s, by=(-.12, -.04, .0)); sw = hands(twist(s, 42), by=(.05, .02, 0)); se = hands(twist(s, 58), by=(.0, .28, -.12))
    shot("sweep", "low across the front, down on the right knee, sweeping round to the left", [(8, blend(top, sb, .8)), (12, sb), (16, sw), (23, se), (33, se)])
    f = at("shots7", 6); f = edit(f, hips=f[1] + [0, -.05, .12], LeftFoot=J(f, "LeftFoot") + [.02, 0, .30]); fe = hands(twist(at("drive6", 12), 24), by=(.02, -.14, .04))
    shot("flick", "with the wrists, turning the ball off the pads to the left side, stepping forward, and holds the finish", [(8, blend(top, f, .75)), (12, f), (16, hands(twist(f, 14), by=(.10, .22, .12))), (24, fe), (34, fe)])
    a = at("pull3", 14); b = hands(twist(at("shots6", 16), 0), by=(-.02, -.42, -.06)); w = twist(at("shots6", 30), 20); e = at("pull6", 30)
    shot("slog_mid", "violently upward across the body for a huge hit, clearing the front leg and rotating the hips", [(7, a), (12, b), (16, w), (23, e), (35, e)])
    l = at("shots8", dz=.0); shot("leave", "up out of the way and lets the ball pass, holding the arms high above the shoulder", [(7, blend(top, l, .7)), (12, l), (24, l), (32, l)])
    stand = still("idle", 0, 20)
    # Between the wickets, and milestones.
    up = edit(rest, LeftHand=(.34, 1.88, .20), RightHand=(-.26, .92, .16))
    clip("bat_fifty", 100, "A person standing raises a stick high above the head with the left hand to salute the crowd, turns to look around, holds it up, then lowers it.", [(0, rest), (30, up), (60, twist(up, 25, 15)), (99, rest)])
    clip("bat_bowled", 80, "A person standing side-on swings and misses, looks back over the right shoulder behind, drops the head in disappointment and slumps.", [(0, top), (9, hands(at("drive5", 0), by=(0, -.05, 0))), (30, turn(twist(stance, -55, -75), 0)), (46, turn(twist(stance, -55, -75), 0))])
    lg = turn(pose("shots4"), 6); lg = move(lg, *(-lg[1] * [1, 0, 1])); lg = edit(lg, hips=lg[1] + [0, -.10, 0], LeftHand=(.16, .34, .92), RightHand=(-.34, .62, .10)); br = still("bat_run", KEEP.get("bat_run", 0), phase("bat_run"))
    clip("bat_slide", 62, "A person running forward drops into a long sliding lunge, reaching far forward along the ground with the left hand, then stands up.", [(0, move(br, z=-3.0)), (13, lg), (24, move(lg, z=1.0)), (61, move(rest, z=1.35))], samples=4)
    # Bowling. The front foot lands on the origin of its own space; the engine only uses differences.
    LF, RF, RT = "LeftToeBase", "RightFoot", "RightToeBase"
    run0 = still("bowl_run", KEEP.get("bowl_run", 0), phase("bowl_run"))
    zz = lambda p, z, x=0, y=0: move(p, x=x - p[1][0], y=y, z=z - p[1][2])
    g = pose("bowl2"); g = move(g, y=1.06 - g[1][1]); g = (g[0], g[1])
    pin = lambda n, j, z, x=0: pose(n, j, (x, z))
    ffz = 1.52
    clip("bowl_fast", 98, "A person sprints, leaps up, and bowls a cricket ball overarm with a straight right arm, then follows through, jogs on and slows to a stop.",
        [(0, zz(run0, -4.35)), (12, zz(g, -2.32)), (18, pin("bowl3", RF, -ffz)), (21, pin("bowl4", RF, -ffz)), (24, pin("bowl5", RT, -ffz + .14)), (27, pin("bowl6", RT, -ffz + .2)), (38, pin("bowl8", RT, 1.25, -.05)), (97, move(stand, x=.45, z=5.7))], samples=4, event=("release", 27))
    jog0 = still("jog", KEEP.get("jog", 0), phase("jog"))
    short = lambda n, dz, lean=0: edit(pin(n, RF if n == "bowl3" else RT, -1.05), LeftFoot=J(pin(n, RF if n == "bowl3" else RT, -1.05), "LeftFoot") + [0, 0, dz])
    gs = pose("bowl2"); gs = edit(gs, free=("RightFoot", "RightToeBase"), LeftShin=J(gs, "LeftShin")); gs = move(gs, y=1.0 - gs[1][1])
    clip("bowl_spin", 92, "A person jogs up, takes a small skip, turns side-on, pivots on the front foot and bowls a slow cricket ball overarm with a straight right arm, then follows through and stops.",
        [(0, zz(jog0, -2.75)), (14, zz(gs, -1.42)), (21, short("bowl3", -.42)), (26, short("bowl4", -.45)), (30, short("bowl5", -.42)), (34, short("bowl6", -.40)), (47, turn(pin("bowl8", RT, .85, -.02), 20, RT)), (91, move(stand, x=.2, z=3.3))], samples=4, event=("release", 34))
    # In the field.
    rd = still("ready", KEEP.get("ready", 0), 20)
    kn = blend(stand, rd, .62); kx = [J(kn, a + "Shin") + [0, .09, .07] for a in ("Left", "Right")]; kz = (kx[0][2] + kx[1][2]) / 2; kn = edit(kn, hips=[0, .80, kz - .40], LeftHand=kx[0], RightHand=kx[1], LeftArm=(.17, 1.13, kz - .02), RightArm=(-.17, 1.13, kz - .02), it=500)
    clip("ready_2", 110, "A fielder waits bent forward with both hands resting on the knees, looking ahead, swaying slightly.", sway(kn, 110, 12, hips=(.02, -.01, .0), hand=(0, 0, 0)), samples=2)
    dv = pose("field1"); dv = turn(dv, 78); dv = move(dv, x=.78 - dv[1][0], y=.62 - dv[1][1], z=.12 - dv[1][2])
    ld = pose("field2"); ld = turn(ld, 72); ld = move(ld, x=1.40 - ld[1][0], y=.16 - ld[1][1], z=.16 - ld[1][2])
    push = edit(rd, hips=rd[1] + [.22, -.10, .05], free=("RightFoot",), LeftHand=(.62, .62, .42), RightHand=(.18, .60, .55))
    DIVE = "A person dives sideways to the left at full stretch to catch a ball with both hands, lands on the chest, slides on the ground, then gets up on to the feet."
    clip("dive_L", 84, DIVE, [(0, rd), (7, push), (15, dv), (21, ld), (30, move(ld, x=.18)), (83, move(rd, x=2.0, z=.1))], samples=4, event=("grab", 15))
    kc = pose("field8"); kc = move(kc, *(-kc[1] * [1, 0, 1]))
    clip("keep_crouch", 100, "A person squats low on both feet with both hands together near the ground in front, watching, swaying slightly.", sway(kc, 100, 11, hips=(.02, -.012, .0), hand=(0, .0, 0)), samples=2)
    clip("keep_take_L", 84, DIVE, [(0, kc), (7, edit(kc, hips=kc[1] + [.25, .1, .05], LeftHand=(.6, .5, .4), RightHand=(.25, .5, .5))), (15, dv), (21, ld), (30, move(ld, x=.15)), (83, move(rd, x=1.9, z=.1))], samples=4, event=("grab", 15))
    rise = edit(kc, hips=kc[1] + [0, .22, .02], LeftHand=(.075, .80, .58), RightHand=(-.075, .80, .58)); soft = hands(rise, by=(0, .04, -.22))
    clip("keep_take", 50, "A person rises from a squat and catches a ball with both hands in front of the waist, drawing it in to the body.", [(0, kc), (13, rise), (16, rise), (24, soft), (49, still("idle", 0, 20))], event=("grab", 16), samples=3)
    st = edit(soft, hips=soft[1] + [.12, -.02, -.04], LeftHand=(.62, .60, -.10), RightHand=(.50, .60, -.06))
    clip("keep_stump", 50, "A crouched person catches a ball and quickly swipes both hands to the left side, knocking something down, then stands.", [(0, soft), (4, soft), (12, st), (17, st), (49, still("idle", 0, 20))], event=("break", 12), samples=3)
    lo = edit(rd, hips=rd[1] + [0, -.20, .04], LeftHand=(.07, .40, .62), RightHand=(-.07, .40, .62))
    clip("catch_low", 50, "A person crouches and catches a low ball with both hands close to the ground, then draws it in to the chest and stands.", [(0, rd), (14, lo), (18, lo), (49, still("idle", 0, 20))], event=("grab", 16), samples=3)
    hi = pose("field7"); hi = move(hi, *(-hi[1] * [1, 0, 1]))
    clip("catch_high", 54, "A person looks up and catches a high ball with both hands above the head, then brings it down to the chest.", [(0, rd), (13, hi), (17, hi), (53, still("idle", 0, 20))], event=("grab", 16), samples=3)
    rn = still("jog", KEEP.get("jog", 0), phase("jog")); pk = turn(pose("field3"), 0); 
    clip("pickup_run", 46, "A person running forward bends down low and scoops up a ball from the ground with the right hand, and keeps running.", [(0, zz(rn, -1.9)), (16, zz(pk, 0)), (30, None)], event=("grab", 16), samples=4)
    CLIPS["pickup_run"]["keys"].pop()
    dn = edit(kc, hips=kc[1] + [0, .06, .0], LeftHand=(-.02, .13, .52), RightHand=(-.14, .10, .55))
    clip("pickup_still", 50, "A person standing crouches down and picks up a ball from the ground with both hands, then stands up holding it.", [(0, rd), (16, dn), (49, still("idle", 0, 20))], event=("grab", 16), samples=3)
    cr = edit(zz(rn, 0), LeftHand=(.06, 1.38, .46), RightHand=(-.06, 1.38, .46), free=FEET)
    clip("catch_run", 46, "A person running forward catches a ball with both hands in front of the chest and keeps running, slowing down.", [(0, zz(rn, -1.9)), (16, cr)], event=("grab", 16), samples=4)
    sl = turn(pose("field6"), 90); sl = move(sl, y=.0)
    clip("slide_stop", 76, "A person running forward slides down on the left hip along the ground, stops a ball with the right hand, then gets back up to the feet.", [(0, zz(rn, -2.6)), (20, zz(sl, 0)), (26, zz(sl, .35))], event=("grab", 20), samples=4)
    ck = pose("field4", RF, (0, -.55)); rl = pose("field5", RT, (-.05, -.50))
    clip("throw_over", 54, "A person steps forward and throws a ball hard overarm with the right hand, follows through, then stands.", [(0, stand), (9, ck), (17, rl), (23, None)], event=("release", 17), samples=4)
    CLIPS["throw_over"]["keys"].pop()
    ua = edit(rl, LeftHand=(.32, 1.0, -.1), RightHand=(-.15, .92, .62)); ub = edit(ck, hips=ck[1] + [0, -.06, .1], LeftHand=(.3, .9, .35), RightHand=(-.30, .75, -.60))
    clip("throw_under", 54, "A person steps forward and tosses a ball underarm with the right hand, then stands.", [(0, stand), (9, ub), (17, ua)], event=("release", 17), samples=4)
    # Emotion.
    ap = edit(stand, hips=stand[1] + [0, -.13, -.03], LeftHand=(.34, 1.74, .46), RightHand=(-.34, 1.74, .46)); ap2 = edit(stand, hips=stand[1] + [0, -.20, .02], LeftHand=(.36, 1.52, .58), RightHand=(-.32, 1.70, .52))
    clip("appeal", 100, "A person crouches slightly and throws both arms up in the air, shouting an appeal, holding both arms raised and shaking them.", [(0, stand), (10, ap), (24, ap2), (38, ap), (54, ap2), (70, ap), (99, stand)])
    ro = edit(stand, hips=stand[1] + [0, -.10, .02], LeftHand=(.40, 1.02, .26), RightHand=(-.40, 1.02, .26)); ro2 = edit(stand, hips=stand[1] + [0, -.16, .0], LeftHand=(.46, 1.22, .30), RightHand=(-.46, 1.22, .30))
    clip("celebrate_roar", 90, "A person clenches both fists by the hips, bends the knees, leans back and roars in triumph, pumping both fists.", [(0, stand), (10, ro2), (18, ro), (28, ro2), (36, ro), (54, ro), (89, stand)])
    hu = edit(stand, hips=stand[1] + [0, -.05, -.06], LeftHand=(.60, 1.34, .34), RightHand=(-.60, 1.34, .34), LeftArm=(.20, 1.32, .12), RightArm=(-.20, 1.32, .12))
    clip("huddle", 110, "A person stands leaning forward in a huddle, both arms out to the sides around the shoulders of teammates, swaying slightly.", sway(hu, 110, 14, hips=(.02, -.012, .01), hand=(0, .01, 0)), samples=2)
    # Umpires. Signals follow the laws: each is built on the standing pose.
    us = still("ump_idle", KEEP.get("ump_idle", 0), 30); um = lambda **k: edit(us, **k)
    lh, rh = J(us, "LeftHand"), J(us, "RightHand"); S1 = "An umpire standing upright "
    sig = lambda name, n, text, keys, **k: clip(name, n, S1 + text, [(0, us), *keys, (n - 1, us)], samples=2, **k)
    a = um(RightHand=(-.16, 1.80, .34), LeftHand=(.24, .86, .06)); sig("ump_out", 78, "raises the right arm slowly with the index finger pointing up, holds it, then lowers it.", [(20, a), (56, a)])
    a = um(RightHand=(-.24, 1.96, .06), LeftHand=(.24, 1.96, .06)); sig("ump_six", 74, "raises both arms straight up above the head, holds, then lowers them.", [(18, a), (50, a)])
    a = um(RightHand=(-.80, 1.42, .06), LeftHand=(.80, 1.42, .06)); sig("ump_wide", 70, "stretches both arms out horizontally to the sides, holds, then lowers them.", [(16, a), (46, a)])
    a = um(RightHand=(-.80, 1.42, .06), LeftHand=(.24, .86, .06)); sig("ump_noball", 70, "stretches the right arm out horizontally to the side, holds, then lowers it.", [(16, a), (46, a)])
    a = um(RightHand=(-.20, 1.96, .08), LeftHand=(.24, .86, .06)); sig("ump_bye", 70, "raises the right hand open above the head, holds, then lowers it.", [(16, a), (46, a)])
    a, b = um(RightHand=(-.70, 1.32, .34), LeftHand=(.24, .86, .06)), um(RightHand=(.06, 1.30, .52), LeftHand=(.24, .86, .06))
    sig("ump_four", 90, "waves the right arm from side to side in front of the chest several times, then lowers it.", [(14, a), (25, b), (36, a), (47, b), (58, a), (69, b)])
    e = lambda x, y: um(LeftHand=(x, y, .42), RightHand=(-x, y, .42)); sig("ump_tv", 90, "draws the shape of a television screen in the air in front with both hands.", [(14, e(.05, 1.58)), (28, e(.32, 1.58)), (43, e(.32, 1.18)), (57, e(.05, 1.18))])

from score import KEEP
def phase(name):
    """First frame, after the model has settled, at which the right foot has just landed."""
    d = np.load(RAW / f"{name}.npz"); n77, _ = names77(); X = d["X"][KEEP.get(name, 0)]; real = "hz" in d; f = X[:, n77.index("RightFoot"), 2] - X[:, 0, 2]
    for t in range(3 if real else 20, len(f) - 3):
        if f[t] == f[t - 3:t + 4].max(): return t + (3 if real else 2)
    return 20
if __name__ == "__main__":
    build(); only = sys.argv[1:]
    if only == ["check"]:
        for k, c in CLIPS.items():
            x = np.stack([fk(*p)[1] for _, p in c["keys"]]); view.SIDE[:] = [[i for i, a in enumerate(N) if a.startswith("Left")], [i for i, a in enumerate(N) if a.startswith("Right")]]
            view.sheet(x, PAR, str(RAW / f"key_{k}.png"), marks=list(range(len(x))), views=((2, 1), (0, 1)), title=k)
        raise SystemExit
    for name, c in CLIPS.items():
        if only and name not in only: continue
        out = RAW / f"{name}.npz"
        if out.exists() and not only: continue
        t = time.time(); o = gen(c["prompt"], c["n"], c["keys"], samples=c.get("samples", 3), steps=35, seed=hash_(name))
        np.savez_compressed(out, **{k: v.astype("f4") for k, v in o.items()}, event=c.get("event", ("", 12))[1], cut=c.get("cut", (0, c["n"])), keys=[f for f, _ in c["keys"]])
        err(o, c["keys"]); sheet(o, RAW / f"{name}.png", title=name, marks=sorted({f for f, _ in c["keys"]} | set(range(0, c["n"], 7)))[:20]); print(name, round(time.time() - t), flush=True)
