"""Take the arms, gloves and bat of each stroke through the positions measured from film of real batters.

`grip.py` swings the bat along its keys and keeps the wrists in range, but it knows nothing of where a batter's hands and
elbows go on the way. `swing.json` does: for each moment before and after the ball is hit, the way each upper arm points
and where the hands are from between the shoulders. See PLAYER_SPEC.md for the film. The bat meets the ball as before.

Run it last, on finished clips which it has not been through yet: python swing.py [stroke ...]
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import torch
from scipy.interpolate import BSpline, PchipInterpolator
from scipy.ndimage import gaussian_filter1d, maximum_filter1d
from scipy.spatial.transform import RotationSpline

import grip
import shoulder
from clear import between
from grip import _exp, _un
from rigmath import BI, BP, HAND, REST, Q, T, ease, mv, slerp, unit

FILM = json.loads(Path(__file__).with_name("swing.json").read_text())
BAT = BI["socket_bat"]
SIDES = dict(L=1, R=-1)
# Which film a stroke follows, and until when. Cross-bat strokes share the backlift and then reach for the ball in their
# own way.
PLAN = {
    "drive_straight": ("front", .12), "drive_cover": ("front", .12), "drive_on": ("front", .12),
    "loft_straight": ("front", .2), "loft_cover": ("front", .2), "flick": ("front", 0), "slog_mid": ("front", -.06),
    "slog_sweep": ("front", -.06), "sweep": ("front", -.10), "defend_front": ("front", 0), "defend_back": ("block", 1), "cut": ("back", -.08),
    "late_cut": ("back", -.10), "pull": ("back", -.12), "hook": ("back", -.14), "leave": ("back", -.24),
    "bat_bowled": ("front", .04), "scoop": ("front", -.22), "ramp": ("back", -.30), "reverse_sweep": ("front", -.30),
    "switch_hit": ("front", -.30),
}
# The capture for this one stops the bat upright in front of the face, which no wrist can do. It finishes over the
# shoulder like the other loft.
FINISH = {"loft_cover": "loft_straight"}
# drawn.py asks for more than a wrist can do in these, so the bat need not meet the ball at the angle it had.
DRAWN = "scoop", "ramp", "reverse_sweep", "switch_hit"
# How the ramp gets its bat under the ball: seconds before it, where the toe points and which way the blade faces. Out to
# the off side first and then level in front, so the wrists never have to turn over.
UNDER = (-.2, ((-.70, .60, .25), (-.40, -.10, -.90))), (-.1, ((-.72, .10, .65), (-.40, .40, -.80)))
READY = "bat_stance", "bat_trigger"
MISS = .3  # seconds into bat_bowled when the ball goes past the bat
# In a straight-bat stroke the blade lags behind the hands, with its face open to the off side: seconds before the ball,
# and where the toe points.
LAG = ((-.4, None), (-.2, (-.45, .80, -.40)), (-.13, (-.50, .62, -.60)), (-.08, (-.45, .35, -.82)), (-.045, (-.25, -.28, -.93)), (0, None))
OPEN = -.8, -.5, .1
WRIST = dict(bend=(-6, 52), ulnar=(12, 32), turn=(0, 76))
FIRM = dict(bend=60, ulnar=40, turn=180)  # how firmly each is held to its range
AXIAL = -30, 75  # turn of the upper arm as `shoulder.AXIAL` counts it
D = torch.float64
TRUNK = "spine", "spine2", "chest", "neck", "head", "clavicle_L", "clavicle_R"
SWEET = torch.tensor([0, .69, .018], dtype=D)  # where the ball meets the bat


def tt(a):
    return torch.tensor(np.asarray(a), dtype=D)


def trunk(p, side_on=None):
    """Halfway between the trunk's own frame and an upright one facing the same way. x points to the batter's left.
    `side_on` stops it from turning more than so many degrees towards the bowler."""
    a, b, c, d = (p[:, BI[n]] for n in ("upperarm_L", "upperarm_R", "thigh_L", "thigh_R"))
    y = unit(a + b - c - d)
    x = a - b
    x = unit(x - (x * y).sum(1, keepdims=True) * y)
    own = np.stack([x, y, np.cross(x, y)], -1)
    x = unit(x * [1, 0, 1])
    up = np.broadcast_to([0., 1, 0], x.shape)
    F = slerp(own, np.stack([x, up, np.cross(x, up)], -1), .5)
    if side_on is not None:
        open_ = np.unwrap(np.arctan2(x[:, 0], x[:, 2]))
        F = Q.from_rotvec(np.outer(np.minimum(np.radians(side_on) - open_, 0), [0, 1, 0])).as_matrix() @ F
    return F


def film(name, time):
    rows = FILM[name]
    at = np.array([r[0] for r in rows])
    f = PchipInterpolator(at, np.array([sum(r[1:], []) for r in rows]))(np.clip(time, at[0], at[-1]))
    return dict(R=unit(f[:, :3]), L=unit(f[:, 3:6])), f[:, 6:]


def over(x, limit):
    return torch.relu(x - limit) ** 2


def nearest(points, clothes):
    """The surface of the clothes next to each point: a place and a normal, or nothing near."""
    n, k = points.shape[:2]
    at, way, on = np.zeros((n, k, 3)), np.zeros((n, k, 3)), np.zeros((n, k))
    for t, (tree, c, normal) in enumerate(clothes):
        d, i = tree.query(points[t], k=4)
        way[t] = unit(normal[i].mean(1))
        at[t] = c[i].mean(1)
        on[t] = d[:, 0] < .2
    return tt(at), tt(way), tt(on)


def swing(r, p, fps, clothes, arms, hands, want, turn, left, meet=None, hit=None, legs=(), pace=None, loft=False, lead=False, loose=False, say=""):
    """Solve the bat's path, how the gloves sit on it and both elbows together.

    arms: the way each upper arm should point {side: (direction, weight)}. hands: where the hands should be, and weight.
    want: the bat's turn, with weight `turn`. left: across the chest. pace: how fast
    the toe should go in each frame, or nothing. loft: whether both elbows open as they do in a lofted drive. meet: where the ball is on frame `hit`, when the bat strikes it. lead: whether to meet it with the bat turned as in `want`.
    loose: whether the hands and the bat may shift to suit the wrists as they meet it."""
    n, dt = len(r), 1 / fps
    P0, R0 = p[:, BAT].copy(), r[:, BAT].copy()
    bone = {s: [BI[f"{b}_{s}"] for b in ("upperarm", "forearm", "hand")] for s in "LR"}
    sh = {s: tt(p[:, bone[s][0]]) for s in "LR"}
    # Each glove as the bat carries it, and its wrist from the top of the handle.
    G = {s: tt(T(R0) @ r[:, bone[s][2]] @ HAND[s]) for s in "LR"}
    off = {s: tt(mv(T(R0), p[:, bone[s][2]] - P0)) for s in "LR"}
    l1, l2 = np.linalg.norm(REST[BI["forearm_L"]] - REST[BI["upperarm_L"]]), np.linalg.norm(REST[BI["hand_L"]] - REST[BI["forearm_L"]])
    aim = {s: tt(arms[s][0]) for s in "LR"}
    sway = {s: tt(arms[s][1]) for s in "LR"}
    goal, pull = tt(hands[0]), tt(hands[1])
    Rw, hold, left = tt(want), tt(turn), tt(left)
    # The way the blade faces only matters around the moment it meets the ball. A batter opens it on the way.
    t = np.full(n, 9.) if hit is None else (np.arange(n) - hit) * dt
    face = tt(np.stack([np.ones(n), .4 + .6 * ease((t + .1) / .07) * (1 - ease((t - .05) / .15)), np.ones(n)], -1))

    def across(u, s):
        """The price of an upper arm lying further across the chest than it should."""
        x = SIDES[s] * -left
        return sway[s] * 14 * over((u * x).sum(-1), ((aim[s] * x).sum(-1) + .15).clamp_min(.15))

    chest = tt(T(r[:, BI["chest"]]))

    def flapping(u, w, s):
        """The bottom hand's elbow stays down until the hands are up."""
        return 150 * over(u[:, 1], -.35) * ((sh[s][:, 1] - w[:, 1] - .05) / .1).clamp(0, 1) if s == "R" else 0

    def wound(u, e, s):
        """The price of an upper arm turned about its own length further than a sleeve can follow. A straighter arm
        shows less of it."""
        flip = tt([SIDES[s], 1, 1])
        u, e = ((chest @ x[..., None])[..., 0] * flip for x in (u, e))
        down = tt([0, -1, 0])
        # The forearm with the upper arm brought down to the side.
        x = e - (u + down) * ((u + down) * e).sum(-1, keepdim=True) / (1 - u[:, 1:2]).clamp_min(.08) + 2 * (u * e).sum(-1, keepdim=True) * down
        mid, half = np.radians(AXIAL)
        size = (x[:, 0] ** 2 + x[:, 2] ** 2 + 1e-6).sqrt()
        return 20 * torch.relu(np.cos(half) * size - x[:, 2] * np.cos(mid) - x[:, 0] * np.sin(mid)) ** 2

    def basis(gap):
        m = max(4, int(np.ceil((n - 1) / gap)) + 1)
        knots = np.r_[[0] * 3, np.linspace(0, n - 1, m), [n - 1] * 3]
        return tt(BSpline.design_matrix(np.arange(n).astype(float), knots, 3).toarray())

    # Which side of the line from shoulder to wrist each elbow starts on.
    side = dict(aim)

    def pose(M, W, S, Z):
        R, P, out = Rw @ _exp(W), tt(P0) + M, {}
        for i, s in enumerate("LR"):
            c, d, o = torch.cos(Z[:, i]), torch.sin(Z[:, i]), torch.zeros(n, dtype=D)
            RR = R @ torch.stack([c, o, d, o, o + 1, o, -d, o, c], -1).reshape(-1, 3, 3)
            w = P + (RR @ off[s][..., None])[..., 0]
            v = w - sh[s]
            L = v.norm(dim=-1, keepdim=True)
            u = v / L
            q = L.clamp(abs(l1 - l2) + .01, l1 + l2 - .002)
            x = (q * q + l1 * l1 - l2 * l2) / (2 * q)
            h = (l1 * l1 - x * x).clamp_min(1e-6).sqrt()
            m = _un(side[s] - (side[s] * u).sum(-1, keepdim=True) * u)
            a = S[:, i:i + 1]
            m = m * torch.cos(a) + torch.cross(u, m, dim=-1) * torch.sin(a)
            el = sh[s] + u * x + m * h
            e = _un(w - el)
            out[s] = RR @ G[s], w, el, e, _un(-m + (m * e).sum(-1, keepdim=True) * e), L[:, 0], h[:, 0]
        return R, P, out

    toe = P0 + want[:, :, 1] * .86
    rush = np.linalg.norm(np.diff(toe, axis=0), axis=1) / dt
    rush = tt(gaussian_filter1d(maximum_filter1d(rush, int(.12 * fps)), .03 * fps) + .5)
    if hit is not None:
        rush[:hit + round(.15 * fps)] = 99
    d2 = lambda x: (x[2:] - 2 * x[1:-1] + x[:-2]) / dt ** 2 / 900
    d3 = lambda x: (x[3:] - 3 * x[2:-1] + 3 * x[1:-2] - x[:-3]) / dt ** 3 / 27000

    def flesh(R, P, A):
        """Points which must stay out of the clothes, with their radius."""
        pts, rad = [], []
        for s in "LR":
            H, w, el, *_ = A[s]
            for q, d in ((sh[s] * .3 + el * .7, .03), (el, .036), (el * .65 + w * .35, .038), (el * .3 + w * .7, .034),
                         (w + H[..., 1] * .05, .045), (w + H[..., 1] * .10 + H[..., 2] * .03, .05)):
                pts.append(q)
                rad.append(d)
        for f in (0., .3, .45, .6, .84):
            for e in ((0,) if f < .3 else (-.05, .05)):
                pts.append(P + R[..., 1] * f + R[..., 0] * e)
                rad.append(.022)
        return torch.stack(pts, 1), tt(rad)

    def cost(M, W, S, Z, near):
        R, P, A = pose(M, W, S, Z)
        c = {}
        k = 60 * dt
        c["bat"] = k * (hold[:, None] * W ** 2 * face).sum()
        mid = (A["L"][1] + A["R"][1]) / 2
        c["hands"] = k * (pull * ((mid - goal) ** 2).sum(-1)).sum() * 60
        pts = torch.stack([P, P + R[..., 1] * .84, P + R[..., 1] * .4 + R[..., 2] * .2], 1)
        c["smooth"] = (d3(pts) ** 2).sum() * 12 * dt + (d2(pts) ** 2).sum() * .6 * dt
        # Nor does a pair of hands jump.
        c["jolt"] = k * over((d2(mid) ** 2).sum(-1).add(1e-8).sqrt(), .15).sum() * 200
        c["roll"] = k * ((Z ** 2).sum() * .8 + over(Z.abs(), .35).sum() * 40) + (d2(Z) ** 2).sum() * .4 * dt
        going = lambda x: ((x[1:] - x[:-1]) ** 2).sum(-1).add(1e-8).sqrt() / dt
        # Off the ball the bat may take another way, but it has no reason to hurry.
        c["rush"] = k * over(going(P + R[..., 1] * .86), rush).sum() * 3
        if pace is not None:
            c["pace"] = k * (tt(pace[1:] > 0) * (going(P + R[..., 1] * .86) - tt(pace[1:])) ** 2).sum() * (.7 if loft else .4 if say.startswith("drive_") else 2.5)
        for i, s in enumerate("LR"):
            H, w, el, e, b, L, h = A[s]
            # An elbow has no reason to go much faster than its hand.
            c["elbow"] = c.get("elbow", 0) + k * (over(going(el - sh[s]) - going(w - sh[s]), 2.5) + over(going(el), 5)).sum() * 5
            c["arm" + s] = k * (sway[s] * ((_un(el - sh[s]) - aim[s]) ** 2).sum(-1) + across(_un(el - sh[s]), s) + wound(_un(el - sh[s]), e, s) + flapping(_un(el - sh[s]), w, s)).sum()
            # A nearly straight arm has no pole of its own.
            c["pole"] = c.get("pole", 0) + k * (.25 * (h / .1).clamp(max=1) ** 2 * (1 - torch.cos(S[:, i]))).sum()
            # A bent arm could fold the other way without moving much, but its sleeve would spin. It has to straighten first.
            bent = (torch.minimum(h[1:], h[:-1]) / .07).clamp(max=1) ** 2
            c["flow"] = c.get("flow", 0) + k * (bent * over(((b[1:] - b[:-1]) ** 2).sum(-1).add(1e-8).sqrt() / dt / 30, .6)).sum() * 24
            for q, (part, (m, half)) in zip(grip.wrist(H, e, b, SIDES[s]), WRIST.items()):
                x = q - np.radians(m)
                c["wrist"] = c.get("wrist", 0) + k * (over(x.abs(), np.radians(half)) * FIRM[part] + x * x * .12).sum()
                if part == "turn":
                    # From one frame to the next, the shorter way round.
                    x = q[1:] - q[:-1]
                    x = torch.atan2(torch.sin(x), torch.cos(x)) / dt / 30
                    c["flow"] = c.get("flow", 0) + k * over(x.abs(), .6).sum() * 12
                else:
                    c["flow"] = c.get("flow", 0) + (d2(q) ** 2).sum() * .4 * dt
            c["reach"] = c.get("reach", 0) + k * (over(L, l1 + l2 - .005) * 6e3 + over(.2 - L, 0) * 600).sum()
            c["elbow"] = c.get("elbow", 0) + (d2(S[:, i]) ** 2).sum() * .15 * dt + (d2(el) ** 2).sum() * 1.5 * dt
        if loft:
            # Peploe et al. (2014): the front elbow opens 29.7 degrees in the last fifth of a second, and the back one is at 126.3.
            front, back = (torch.arccos((-_un(A[s][2] - sh[s]) * A[s][3]).sum(-1).clamp(-.9999, .9999)) for s in "LR")
            opened = front[hit] - front[hit - round(.2 * fps)]
            c["loft"] = 60 * (over((opened - np.radians(29.7)).abs(), .1) + over((back[hit] - np.radians(126.3)).abs(), .1))
        q, rad = flesh(R, P, A)
        at, way, on = near
        c["cloth"] = k * (on * torch.relu(rad + .004 - ((q - at) * way).sum(-1)) ** 2).sum() * 900
        for f in (.2, .4, .6, .75, .85):
            q = P + R[..., 1] * f
            c["floor"] = c.get("floor", 0) + k * over(.014 - q[:, 1], 0).sum() * 4e3
            for a, b, rr in legs:
                ab = b - a
                u = (((q - a) * ab).sum(-1) / (ab * ab).sum(-1)).clamp(0, 1)
                c["legs"] = c.get("legs", 0) + k * over(rr - (q - a - ab * u[:, None]).norm(dim=-1), 0).sum() * 300
        if meet is not None:
            t = torch.arange(n, dtype=D) - hit
            near_hit = torch.exp(-.5 * (t / (.012 * fps)) ** 2)
            c["ball"] = 3e4 * ((P[hit] + R[hit] @ SWEET - tt(meet)) ** 2).sum() + (20 if loose else 300 if lead else 4e3) * ((P[hit] - tt(meet - want[hit] @ SWEET.numpy() if lead else P0[hit])) ** 2).sum() + (3 if loose else 15 if lead else 60) * (near_hit * (W ** 2).sum(-1)).sum()
        return c

    def round_the_arm(cur):
        """Put each elbow on the best smooth way round its arm, whichever side it was on."""
        M, W, _, Z = cur
        ways = np.radians(np.arange(-180, 180, 10))
        price, spots, facing = np.zeros((2, n, len(ways))), np.zeros((2, n, len(ways), 3)), np.zeros((2, n, len(ways), 5))
        for j, a in enumerate(ways):
            R, P, A = pose(M, W, torch.full((n, 2), float(a), dtype=D), Z)
            q, rad = flesh(R, P, A)
            at, way, on = nearest(q.numpy(), clothes)
            deep = on * torch.relu(rad + .004 - ((q - at) * way).sum(-1)) ** 2 * 900
            for i, s in enumerate("LR"):
                H, w, el, e, b, L, h = A[s]
                c = sway[s] * ((_un(el - sh[s]) - aim[s]) ** 2).sum(-1) + across(_un(el - sh[s]), s) + wound(_un(el - sh[s]), e, s) + flapping(_un(el - sh[s]), w, s) + deep[:, i * 6:i * 6 + 4].sum(-1)
                for x, (part, (m, half)) in zip(grip.wrist(H, e, b, SIDES[s]), WRIST.items()):
                    if part == "turn":
                        facing[i, :, j] = torch.cat([b, torch.cos(x)[:, None], torch.sin(x)[:, None]], 1).numpy()
                    x = x - np.radians(m)
                    c = c + over(x.abs(), np.radians(half)) * FIRM[part] + x * x * .12
                price[i, :, j], spots[i, :, j] = c.numpy(), el.numpy()
        for i, s in enumerate("LR"):
            el = spots[i, np.arange(n), shoulder.route(price[i], spots[i], .0625 / dt ** 2 / (60 * dt), facing[i], 6)]
            a = sh[s].numpy()
            u = unit(pose(M, W, torch.zeros(n, 2, dtype=D), Z)[2][s][1].numpy() - a)
            m = el - a
            side[s] = tt(unit(gaussian_filter1d(m - (m * u).sum(1, keepdims=True) * u, .012 * fps, axis=0)))

    # Begin with the hands where the film has them.
    start = hands[0] - P0 - mv(want, (off["L"] + off["R"]).numpy() / 2)

    def solve(plan):
        side.update(aim)
        cur = [torch.zeros(n, m, dtype=D) for m in (3, 3, 2, 2)]
        cur[0] = tt(gaussian_filter1d(start, .02 * fps, axis=0))
        for gap, steps, gentle in plan:
            if gap > 2:
                with torch.no_grad():
                    round_the_arm(cur)
                cur[2] = torch.zeros(n, 2, dtype=D)
            B = basis(gap * fps / 60)
            inv = torch.linalg.pinv(B)
            X = [(inv @ v).clone().requires_grad_(True) for v in cur]
            for _ in range(3):
                with torch.no_grad():
                    near = nearest(flesh(*pose(*(B @ v for v in X)))[0].numpy(), clothes)
                opt = torch.optim.LBFGS(X, lr=1, max_iter=steps, history_size=30, line_search_fn="strong_wolfe", tolerance_change=1e-9)

                def f():
                    opt.zero_grad()
                    c = sum(v * (gentle if k in ("flow", "wrist", "pace") else 1) for k, v in cost(*(B @ v for v in X), near).items())
                    c.backward()
                    return c

                opt.step(f)
            cur = [(B @ v).detach() for v in X]
        with torch.no_grad():
            c = cost(*cur, near)
        return sum(map(float, c.values())), c, cur, dict(side)

    # The search gets stuck unless the stiffest limits come in slowly, and where depends on the stroke. Take the best of a few.
    plans = [((5, 120, 1), (3, 160, 1), (2, 220, 1)), ((8, 120, .1), (5, 120, .3), (3, 160, 1), (2, 220, 1))]
    if not lead:
        plans += [((5, 120, .1), (3, 160, .3), (2, 260, 1)), ((5, 160, .02), (4, 160, .1), (3, 160, .4), (2, 260, 1))]
    _, c, cur, best = min((solve(x) for x in plans), key=lambda x: x[0])
    side.update(best)
    with torch.no_grad():
        R, P, A = pose(*cur)
    if say:
        print("  ", say, {k: round(float(v), 1) for k, v in c.items()}, flush=True)
    r, p = r.copy(), p.copy()
    r[:, BAT], p[:, BAT] = R.numpy(), P.numpy()
    for s in "LR":
        a, b, h = bone[s]
        H, w, el = (x.numpy() for x in A[s][:3])
        r[:, a] = between(p[:, b] - p[:, a], el - p[:, a]) @ r[:, a]
        r[:, b] = between(p[:, h] - p[:, b], w - el) @ r[:, b]
        r[:, h] = H @ HAND[s].T
        p[:, b], p[:, h] = el, w
    return r, p


def limbs(p):
    """The legs with their pads, for the bat to stay out of."""
    out = []
    for s in "LR":
        a, b, c = (tt(p[:, BI[f"{x}_{s}"]]) for x in ("thigh", "shin", "foot"))
        out += [(a, b, .095), (b, c, .105)]
    return out


def upper(p, s):
    return unit(p[:, BI[f"forearm_{s}"]] - p[:, BI[f"upperarm_{s}"]])


def middle(p, bone):
    return (p[:, BI[f"{bone}_L"]] + p[:, BI[f"{bone}_R"]]) / 2


def struck(r, p, hit):
    """Where the ball is, for the bat to meet it as it does here."""
    return p[hit, BAT] + r[hit, BAT] @ SWEET.numpy()


def stroke(name, r, p, info, clothes, lead=None, finish=None, meet=None):
    """`lead` is the solved clip from the middle of the stroke's grid. The clips around it keep its arms, so that the game
    can blend between them. `meet` is where the bat strikes the ball, if not where it does in `r` and `p`. `finish` is another stroke to follow once the ball is hit."""
    fps = info["fps"]
    kind, until = PLAN[name.split("__")[0]]
    ball = info["events"].get("contact")
    hit = round((MISS if ball is None else ball) * fps)
    if ball is not None and meet is None:
        meet = struck(r, p, hit)
    time = (np.arange(len(r)) - hit) / fps
    way, hands = film(kind, time)
    # The batters on film stay side-on until the ball is hit.
    F = trunk(p, 34 if kind == "front" else None)
    follow = 1 - ease((time - until) / .12)
    own = {s: mv(T(F), upper(p, s)) for s in "LR"}
    bat, after = r[:, BAT].copy(), middle(p, "hand")
    if finish:
        r1, p1 = (x[np.clip(np.round(np.arange(len(r)) * finish[2] / fps).astype(int), 0, len(x) - 1)] for x in finish[:2])
        F1, share = trunk(p1, 34 if kind == "front" else None), ease((time - .03) / .15) * (1 - ease((time - 1.1) / .4))
        own = {s: unit(own[s] * (1 - share)[:, None] + mv(T(F1), upper(p1, s)) * share[:, None]) for s in "LR"}
        bat = slerp(bat, F @ T(F1) @ r1[:, BAT], share)
        there = middle(p, "upperarm") + mv(F @ T(F1), middle(p1, "hand") - middle(p1, "upperarm"))
        after = after * (1 - share)[:, None] + there * share[:, None]
    # Every clip ends as it did, for the next one to take over.
    late = ease((time - time[-1] + .4) / .4)
    arms = {}
    for s in "LR":
        # After the ball the arm goes its own way, but in front of the chest rather than flat across it.
        free = own[s] * [-SIDES[s], 1, 1]
        far = np.maximum(free[:, 0] - .6, 0) * (1 - late)
        free = unit(free + np.stack([-far, 0 * far, 1.5 * far], 1)) * [-SIDES[s], 1, 1]
        arms[s] = mv(F, unit(way[s] * follow[:, None] + free * (1 - follow[:, None]))), (2 if until > 0 else 5 + 5 * ease((time - time[-1] + 1) / .3) * (1 - late)) + (1 if kind == "block" else 4) * follow + 6 * late
    share = (follow * ((time < 0) | (until > .3)))[:, None]
    place = middle(p, "upperarm") + mv(F, hands)
    # The ball is not where the film had it, so the hands make for it all the way down and are slow to leave it.
    near = (ease((time + .3) / .3) * (1 - ease(time / .4)))[:, None]
    place = (place + (after[hit] - place[hit]) * near) * share + after * (1 - share)
    want = bat
    firm = 3 * ease((time + .2) / .2)
    # After the ball the hands rise as they were captured, or stay where the film has them.
    pull = 1.2 + (8 if name.startswith("loft_") else 15) * ease((time - .02) / .1) * (1 - share[:, 0])
    if lead:
        r0, p0, fps0 = lead
        at = np.clip(np.round(np.arange(len(r)) * fps0 / fps).astype(int), 0, len(r0) - 1)
        r0, p0 = r0[at], p0[at]
        F0 = trunk(p0, 34 if kind == "front" else None)
        arms = {s: (mv(F @ T(F0), upper(p0, s)), 2.5 + 3.5 * follow + 3 * late) for s in "LR"}
        # A defensive bat stays as straight to a high ball as to a low one, which also keeps the hands clear of the body.
        # A flick does that by lifting the toe.
        solved = F @ T(F0) @ r0[:, BAT]
        other = np.broadcast_to(T(solved[hit]) @ want[hit], want.shape)
        want = solved @ slerp(np.broadcast_to(np.eye(3), want.shape), other, near[:, 0] * dict(defend_front=0, flick=1).get(name.split("__")[0], .5))
        place = middle(p, "upperarm") + mv(F @ T(F0), middle(p0, "hand") - middle(p0, "upperarm"))
        there = meet + want[hit] @ (T(r0[hit, BAT]) @ (middle(p0, "hand") - p0[:, BAT])[hit] - SWEET.numpy())
        place = place + (there - place[hit]) * near
        firm = 3 * np.ones(len(r))
    elif name.startswith(("drive_", "loft_", "flick", "defend_front", "bat_bowled")):
        toe = want[:, :, 1]
        at = np.array([x for x, _ in LAG])
        keys = np.array([toe[np.abs(time - x).argmin()] if v is None else v for x, v in LAG])
        lag = unit(PchipInterpolator(at, keys)(np.clip(time, at[0], 0)))
        want = between(toe, np.where((time < 0)[:, None], lag, toe)) @ want
        z = unit(OPEN - (lag @ OPEN)[:, None] * lag)
        opened = np.stack([np.cross(lag, z), lag, z], -1)
        want = slerp(want, opened, ease((time + .36) / .1) * (1 - ease((time + .1) / .1)))
        firm = 3 * ease((time + .36) / .1)
    elif name == "ramp":
        turns = [want[0], *(np.stack([np.cross(toe, z), toe, z], -1) for toe, z in (unit(np.array(x)) for _, x in UNDER)), want[hit]]
        way = RotationSpline([time[0], *(x for x, _ in UNDER), 0], Q.from_matrix(np.stack(turns)))
        want = np.where((time < 0)[:, None, None], way(np.minimum(time, 0)).as_matrix(), want)
        firm = 5 * ease((time - until) / .1) + 8 * (1 - ease((time - time[0]) / .15))
        pull = np.maximum(pull, 6 * ease((time - until) / .1))
    turn = .8 + firm * (1 if lead else 1 - ease((time - .03) / .12)) + 4 * late
    if lead:
        # The game mixes these clips, so their bats must agree as they meet the ball.
        turn = turn + 6 * np.exp(-.5 * (time / .05) ** 2)
    # Peploe et al. (2014) measured how fast the toe goes as it meets the ball. It gets there without a pause.
    pace = None
    if name.startswith(("drive_", "loft_")):
        peak = 28.4 if name.startswith("loft_") else 20.4
        pace = np.where(time < .005, 3 + (peak - 3) * np.clip((time + .13) / .13, 0, 1) ** 1.5, peak * (1 - 5 * time))
        pace *= (time > -.12) & (time < .07)
    elif name.split("__")[0] in ("cut", "pull", "hook", "slog_mid", "slog_sweep", "sweep"):
        # touchup.mjs timed these to be at their fastest as they meet the ball. Mixing clips costs a little of it.
        toe = p[:, BAT] + r[:, BAT] @ [0, .86, 0]
        pace = np.linalg.norm(np.diff(toe, axis=0, prepend=toe[:1]), axis=1) * fps * ((time > -.12) & (time < .07)) * (1.04 if lead else 1)
    if name.startswith("defend_front"):
        # A dead bat does not bounce.
        pull = np.maximum(pull, 1.2 + 14 * ease((time + .12) / .08))
    if lead:
        pull = np.maximum(pull, 4)
    return swing(r, p, fps, clothes, arms, (place, pull), want, turn, F[:, :, 0],
                 meet, hit, limbs(p), pace, name.startswith("loft_"), lead is not None, name in DRAWN, name)


def ready(name, r, p, info, clothes):
    """The stance, and picking the bat up from it to where every stroke begins."""
    fps, n = info["fps"], len(r)
    # A loop carries on over its own ends.
    more = n // 4
    at = np.arange(-more, n + more) % (n - 1) if info["loop"] else np.arange(n)
    r, p, clothes = r[at], p[at], [clothes[i] for i in at]
    lift = np.zeros(len(at)) if info["loop"] else ease((at / (n - 1) - .3) / .7)
    (stood, low), (up, high) = film("stance", np.zeros(1)), film("front", np.full(1, -.4))
    F, lift = trunk(p), lift[:, None]
    arms = {s: (unit(mv(F, stood[s] * (1 - lift) + up[s] * lift)), np.full(len(at), 4.)) for s in "LR"}
    place = middle(p, "upperarm") + mv(F, low * (1 - lift) + high * lift)
    r, p = swing(r, p, fps, clothes, arms, (place, np.ones(len(at))), r[:, BAT].copy(), np.full(len(at), 1.), F[:, :, 0], say=name, legs=limbs(p))
    if info["loop"]:
        r, p = r[more:more + n], p[more:more + n]
    return r, p


def _one(job):
    # One thread each. The clips share the processor between them.
    torch.set_num_threads(1)
    name, (local, off, keep, info), lead, finish = job
    meet = None
    if lead:
        meet = struck(*shoulder.world(local, off), round(info["events"]["contact"] * info["fps"]))
        # Reaching for the ball jerked the trunk of some of these round for a single frame.
        for b in (BI[x] for x in TRUNK):
            q = Q.from_matrix(local[:, b])
            q = (q[0].inv() * q).as_rotvec()
            local[:, b] = (Q.from_matrix(local[0, b]) * Q.from_rotvec(gaussian_filter1d(q, .03 * info["fps"], axis=0))).as_matrix()
    r, p = shoulder.world(local, off)
    clothes = shoulder.cloth(r, p)
    r, p = ready(name, r, p, info, clothes) if name in READY else stroke(name, r, p, info, clothes, lead, finish, meet)
    shoulder.fold(local, r, p, info["fps"], info["loop"])
    for _ in range(2):
        shoulder.align_creases(local, off, info["fps"])
    # The shoulder can turn too fast for a smooth correction. Bring what is left within 20 degrees.
    shoulder.align_creases(local, off, info["fps"], 0, np.radians(20))
    h = BP[BAT]
    local[:, BAT], off[:, BAT] = T(r[:, h]) @ r[:, BAT], mv(T(r[:, h]), p[:, BAT] - p[:, h])
    if "contact" in info["events"]:
        hit = round(info["events"]["contact"] * info["fps"])
        info["contactPoint"] = struck(r, p, hit).round(5).tolist()
    return name, (local, off, keep, info), (r, p, info["fps"])


def rehearse(clips):
    """The practice drive between balls is the real one at half speed. `touch/life.mjs` has the same clock."""
    local, off, _, info = clips["bat_rehearse"]
    time = np.arange(len(local)) / info["fps"]
    on = ease((time - .35) / .3)
    clock = PchipInterpolator([.4, 1.2, 1.65, 2.1, 2.8, 3.5], [0, .4, .64, .95, 1.6, 2.3])(np.clip(time, .4, 3.5))

    def at(name, t):
        l, o, _, i = clips[name]
        x = np.clip(t * i["fps"], 0, len(l) - 1)
        k = np.minimum(x.astype(int), len(l) - 2)
        f = x - k
        return lambda b: (slerp(l[k, b], l[k + 1, b], f), o[k, b] * (1 - f)[:, None] + o[k + 1, b] * f[:, None])

    start, drive = at("bat_trigger", time), at("drive_straight", clock)
    for b in [*shoulder.bones("L"), *shoulder.bones("R"), BAT]:
        (r0, p0), (r1, p1) = start(b), drive(b)
        local[:, b] = slerp(r0, r1, on)
        if b == BAT:
            off[:, b] = p0 * (1 - on)[:, None] + p1 * on[:, None]


def main(names):
    from multiprocessing import Pool

    from retarget import OUT, glb
    table = json.loads((OUT / "anims.json").read_text())
    clips = shoulder.load(OUT / "anims.glb", table)
    names = [n for n in names or [*READY, *PLAN] if n in clips]
    finish = {n: (*shoulder.world(*clips[m][:2]), clips[m][3]["fps"]) for n, m in FINISH.items()}
    with Pool(max(1, (os.cpu_count() or 2) - 2)) as pool:
        lead = {}
        for n, clip, solved in pool.imap_unordered(_one, [(n, clips[n], None, finish.get(n)) for n in names]):
            clips[n], lead[n] = clip, solved
        around = [n for n in clips if n.split("__")[0] in lead and "__" in n]
        for n in around:
            clips[n][3].update(loop=False, events=table[n.split("__")[0]]["events"])
        for n, clip, _ in pool.imap_unordered(_one, [(n, clips[n], lead[n.split("__")[0]], finish.get(n.split("__")[0])) for n in around]):
            clips[n] = clip
    if "bat_rehearse" in clips and "drive_straight" in names:
        rehearse(clips)
    for n in names:
        info = table[n]
        if "contactPoint" in info:
            info["contactPoint"] = clips[n][3]["contactPoint"]
        for node in sum(info.get("blendSpace", {}).get("grid", []), []):
            node["contactPoint"] = clips[node["clip"]][3]["contactPoint"]
    glb(clips, OUT / "anims.glb")
    (OUT / "anims.json").write_text(json.dumps(table, separators=(",", ":")))


if __name__ == "__main__":
    main(sys.argv[1:])
