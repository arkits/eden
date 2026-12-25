"""Fielding, pivot and locomotion controls. World-space feet, root-relative palm targets."""

from math import sin, cos, tau, pi, radians
from player_motion import pose, mix, clamp, SIDES, rotation, V


def spline(*rows):
    """Shape-preserving Hermite handles. Keep planted coordinates constant."""

    def value(t):
        if t <= rows[0][0]:
            return rows[0][1]
        for i, ((a, A), (b, B)) in enumerate(zip(rows, rows[1:])):
            if t > b:
                continue
            c, C = rows[max(i - 1, 0)]
            d, D = rows[min(i + 2, len(rows) - 1)]
            u = (t - a) / (b - a)

            def interp(x, y, z, w):
                if isinstance(y, tuple):
                    if len(y) == 9:
                        return mix(y, z, u)
                    return tuple(interp(*v) for v in zip(x, y, z, w))
                if y == z:
                    return y
                s = (z - y) / (b - a)

                def tangent(delta, dt):
                    if dt == 0 or delta * s <= 0:
                        return 0
                    v = delta / dt
                    return (b - a) * 2 * v * s / (v + s)

                return (
                    y
                    + (z - y) * u * u * (3 - 2 * u)
                    + u * (1 - u) * ((1 - u) * tangent(y - x, a - c) - u * tangent(w - z, d - b))
                )

            return {k: interp(C[k], A[k], B[k], D[k]) for k in A}
        return rows[-1][1]

    return value


def run(t, speed, cycle, mode):
    phase = t / cycle
    stride = speed * cycle / 30
    distance = phase * stride
    drive = clamp((speed - 3.5) / 3.8)
    # A shorter stance at top speed leaves time for the heel to recover behind the hip.
    touch = 0.252 + 0.034 * drive
    push = 0.416 + 0.107 * drive
    angle = phase * tau
    lift = sin(angle) ** 2
    y = 0.893 + 0.061 * lift + 0.013 * drive
    lean = 11 + 8 * drive
    sway = sin(angle - 0.32)
    p = pose(
        hip=(0, y, distance),
        body=(14 * sway, -17 * sway, lean + 2 * cos(2 * angle), 3 * cos(angle)),
        look=(-3 * sway, 1, 1.5 * cos(angle)),
        curl=(29, 35),
        pump=1 if mode in ("jog", "sprint", "bowl_run") else 0,
    )
    for side, s in SIDES:
        q = (phase + (0 if s == 1 else 0.5) + 0.5) % 1 - 0.5
        distance_to_plant = q * stride
        if -touch <= distance_to_plant <= push:
            # The foot controller is a world-space ground anchor. Heel rise rolls around the toe.
            f = -q * stride
            h = 0
            pitch = 42 * clamp((distance_to_plant / push - 0.21) / 0.79) ** 1.65
        else:
            u = ((distance_to_plant - push) % stride) / (stride - push - touch)
            f, h, pitch = spline(
                (0, dict(v=(-push, 0, 42))),
                (0.17, dict(v=(-push - 0.105, 0.159 + 0.103 * drive, 69))),
                (0.36, dict(v=(-0.339, 0.245 + 0.119 * drive, 67))),
                (0.58, dict(v=(0.085, 0.145 + 0.068 * drive, 35))),
                (0.80, dict(v=(touch + 0.146, 0.08 + 0.044 * drive, 2))),
                (0.91, dict(v=(touch + 0.106, 0.048, -6))),
                (1, dict(v=(touch, 0, 0))),
            )(u)["v"]
        p[side] = (0.096 * s, h, distance + f, 3 * s, pitch)
        # Arm swings back on the same side as the forward knee.
        punch = s * sin(angle - 0.50)
        upper = radians(-15 + (36 + 11 * drive) * punch)
        forearm = upper + radians(92 + 7 * punch)
        p[side.lower()] = (
            s * (0.239 - 0.066 * punch),
            y + 0.445 - 0.257 * cos(upper) - 0.357 * cos(forearm),
            0.094 + 0.036 * drive + 0.257 * sin(upper) + 0.357 * sin(forearm),
        )
    if mode == "bowl_run":
        p["curl"] = (24, 42)
        p["r"] = (-0.194 - 0.038 * sway, 1.28 - 0.157 * sway, 0.229 - 0.205 * sway)
    if mode == "celebrate_run":
        p.update(
            l=(0.799, 1.62 + 0.072 * sway, 0.059), r=(-0.805, 1.65 - 0.071 * sway, 0.068), look=(14, -15, 5)
        )
    if mode == "bat_run":
        p["body"] = (11 * sway, -10 * sway, 16 + 2 * cos(angle * 2), 2 * cos(angle))
        p["bat"] = (
            0.026 + 0.039 * sway,
            1.145 + 0.04 * lift,
            0.474,
            -0.93,
            -0.322 + 0.125 * sway,
            0.158,
            0.22,
            0.09,
            0.977,
        )
    return p


def pivot(s):
    # The outside foot arrests the old heading. The inside foot opens into the turn.
    def sample(t):
        u = t / 14
        swing = clamp((u - 0.04) / 0.51)
        follow = clamp((u - 0.49) / 0.51)
        smooth = lambda a: a * a * (3 - 2 * a)
        yaw = 90 * s * smooth(u)
        inside = (
            s * (0.121 + 0.298 * smooth(swing)),
            0.145 * sin(pi * swing) ** 1.5,
            0.134 - 0.252 * smooth(swing),
            s * (5 + 89 * smooth(swing)),
            16 * sin(pi * swing),
        )
        outside = (
            s * (-0.119 + 0.456 * smooth(follow)),
            0.115 * sin(pi * follow) ** 1.4,
            0.154 + 0.078 * smooth(follow),
            s * (-5 + 90 * smooth(follow)),
            21 * sin(pi * follow),
        )
        low = sin(u * pi)
        pelvis = yaw - 13 * s * low
        shoulders = yaw + 21 * s * low
        p = pose(
            hip=(s * (0.377 * smooth(u) - 0.137 * low), 0.911 - 0.114 * low, 0.067 * smooth(u) + 0.077 * low),
            body=(pelvis, shoulders, 11 + 12 * low, -8 * s * low),
            look=(yaw + s * 33 * low, 5, 0),
            heading=yaw,
        )
        for side, k in SIDES:
            p[side] = inside if s == k else outside
            p[side.lower()] = tuple(
                rotation(shoulders) @ V((0.268 * k, 1.018 + 0.153 * low, 0.201 + 0.262 * k * s * low))
            )
        return p

    return sample


def decelerate(ready):
    start = run(0, 7.3, 19, "sprint")
    brake = pose(
        hip=(0, 0.838, 0.987),
        body=(-16, 18, -6, -5),
        L=(0.096, 0, 0, 3, 53),
        R=(-0.148, 0, 1.402, -9, 0),
        l=(0.218, 1.309, 0.349),
        r=(-0.368, 1.029, -0.123),
    )
    step = pose(
        hip=(-0.065, 0.811, 1.521),
        body=(12, -16, 2, -6),
        L=(0.211, 0.124, 1.509, 21, 29),
        R=brake["R"],
        l=(0.436, 1.042, 0.079),
        r=(-0.211, 1.223, 0.372),
    )
    settle = dict(
        ready,
        hip=(0.049, 0.736, 1.874),
        L=(0.287, 0, 2.151, 23, 0),
        R=(-0.148, 0, 1.402, -9, 27),
        body=(-9, 12, 28, 3),
    )
    end = dict(ready, hip=(0, 0.787, 2.031), L=settle["L"], R=(-0.29, 0, 2.101, -24, 0))
    return spline(
        (0, start),
        (2, dict(run(2, 7.3, 19, "sprint"), hip=(0, 0.892, 0.416))),
        (5, dict(brake, L=(0.096, 0.12, 0.414, 3, 53))),
        (9, step),
        (13, settle),
        (17, dict(end, R=(-0.235, 0.076, 1.816, -13, 21))),
        (23, end),
    )


def idle_variations(add):
    hips = pose(
        hip=(0.053, 0.932, 0),
        body=(-6, 4, 4, 3),
        l=(0.172, 1.019, 0.072),
        r=(-0.212, 1.018, 0.073),
        curl=(18, 20),
        lead=0.53,
    )
    shift = dict(
        hips,
        hip=(-0.046, 0.931, 0),
        body=(4, -5, 8, -3),
        look=(-23, 8, 0),
        l=(0.216, 1.05, 0.063),
        r=(-0.168, 1.01, 0.083),
    )
    add(
        "idle_2",
        108,
        spline(
            (0, hips),
            (24, dict(hips, look=(22, 1, 0), hip=(0.052, 0.939, 0))),
            (56, shift),
            (86, dict(shift, look=(8, 2, 1))),
            (108, hips),
        ),
        True,
    )
    start = pose(hip=(0, 0.927, 0), l=(0.231, 1.028, 0.253), r=(-0.235, 0.997, 0.23))
    out = dict(start, body=(6, -6, 9, -3), l=(0.32, 1.365, 0.342), r=(-0.298, 1.305, 0.367), curl=(5, 6))
    clap = dict(out, hip=(0.034, 0.895, 0), l=(0.033, 1.345, 0.44), r=(-0.034, 1.375, 0.45), look=(7, -4, 0))
    shout = dict(
        out,
        hip=(-0.039, 0.924, 0),
        body=(-6, 16, 10, 2),
        look=(16, -7, -2),
        l=(0.13, 1.594, 0.257),
        r=(-0.02, 1.585, 0.295),
        curl=(12, 15),
    )
    add(
        "idle_3",
        76,
        spline(
            (0, start),
            (10, out),
            (14, clap),
            (18, out),
            (22, clap),
            (27, out),
            (31, clap),
            (39, out),
            (46, shout),
            (54, dict(shout, look=(17, -12, 3), hip=(-0.045, 0.945, 0))),
            (63, out),
            (76, start),
        ),
        True,
    )


def reflect(p):
    def flip(v, *indices):
        return tuple(-x if i in indices else x for i, x in enumerate(v))

    return dict(
        p,
        hip=flip(p["hip"], 0),
        body=flip(p["body"], 0, 1, 3),
        look=flip(p["look"], 0, 2),
        roll=-p["roll"],
        L=flip(p["R"], 0, 3),
        R=flip(p["L"], 0, 3),
        l=flip(p["r"], 0),
        r=flip(p["l"], 0),
        curl=p["curl"][::-1],
    )


def dive(start, keep):
    # Load the outside leg, take a lateral step and launch off the lead foot.
    load = dict(
        start,
        hip=(-0.049, 0.485 if keep else 0.621, 0.024),
        body=(-6, 11, 41, -9),
        look=(30, 9, -3),
        l=(0.181, 0.569, 0.582),
        r=(-0.489, 0.571, 0.244),
    )
    reach = dict(
        load,
        hip=(0.179, 0.57, 0.067),
        L=(0.548, 0.082, 0.208, 51, 5),
        body=(16, 23, 38, -17),
        l=(0.541, 0.803, 0.561),
        r=(-0.518, 0.589, 0.166),
    )
    plant = dict(
        reach,
        hip=(0.422, 0.586, 0.109),
        L=(0.635, 0, 0.234, 61, 0),
        R=(-0.244, 0.058, 0.046, -7, 25),
        body=(21, 16, 30, -28),
        look=(34, 4, -17),
        roll=-12,
        l=(0.762, 0.746, 0.485),
        r=(-0.114, 0.571, 0.332),
    )
    leap = dict(
        plant,
        hip=(0.79, 0.71, 0.176),
        L=(0.635, 0, 0.234, 61, 41),
        R=(-0.03, 0.238, 0.009, 4, 36),
        body=(8, 9, 23, -49),
        look=(32, 8, -31),
        roll=-35,
        l=(0.996, 0.703, 0.384),
        r=(0.56, 0.932, 0.459),
        cup=0.76,
    )
    grab = dict(
        leap,
        hip=(1.215, 0.59 if keep else 0.64, 0.281),
        L=(0.437, 0.243, 0.221, 19, 23),
        R=(0.371, 0.411, 0.084, -6, 29),
        body=(1, 1, 17, -73),
        look=(31, 6, -51),
        roll=-62,
        l=(1.073, 0.658 if keep else 0.782, 0.45),
        r=(1.061, 0.776 if keep else 0.875, 0.443),
        curl=(11, 11),
    )
    brace = dict(
        grab,
        hip=(1.548, 0.418, 0.371),
        L=(0.739, 0.091, 0.253, 9, 12),
        R=(0.692, 0.361, 0.135, -8, 19),
        roll=-77,
        body=(-4, -3, 22, -86),
        look=(16, 5, -66),
        l=(1.002, 0.179, 0.487),
        r=(0.964, 0.319, 0.482),
        curl=(29, 29),
    )
    land = dict(
        brace,
        hip=(1.764, 0.217, 0.434),
        L=(0.928, 0.023, 0.343, 8, 4),
        R=(1.022, 0.326, -0.027, -16, 27),
        body=(-3, -8, 32, -90),
        roll=-85,
        look=(5, 3, -69),
        l=(0.887, 0.134, 0.54),
        r=(0.864, 0.239, 0.549),
    )
    skid = dict(
        land,
        hip=(2.082, 0.220, 0.524),
        L=(1.262, 0.023, 0.449, 8, 0),
        R=(1.483, 0.151, 0.061, -23, 31),
        body=(-9, -17, 34, -89),
        look=(1, 16, -66),
        l=(0.686, 0.129, 0.468),
        r=(0.668, 0.241, 0.484),
    )
    stop = dict(
        skid,
        hip=(2.167, 0.225, 0.545),
        L=(1.437, 0.018, 0.404, -4, 5),
        R=(1.613, 0.064, 0.104, -31, 28),
        body=(-19, -16, 38, -78),
        roll=-74,
        look=(2, 15, -47),
        l=(0.603, 0.183, 0.582),
        r=(0.497, 0.301, 0.57),
    )
    prop = dict(
        stop,
        hip=(2.128, 0.291, 0.522),
        L=(1.701, 0.056, 0.387, -24, 22),
        R=(1.937, 0, 0.115, -11, 55),
        body=(-21, -23, 49, -49),
        roll=-43,
        look=(-6, 27, -24),
        l=(0.446, 0.13, 0.442),
        r=(0.134, 0.493, 0.486),
    )
    knee = dict(
        prop,
        hip=(2.068, 0.444, 0.495),
        L=(2.299, 0, 0.931, 18, 0),
        R=(1.963, 0, 0.109 if keep else 0.041, -4, 62),
        body=(-8, 9, 39, -7),
        roll=-3,
        look=(-4, 17, -6),
        l=(0.431, 0.463, 0.457),
        r=(-0.177, 0.593, 0.528),
    )
    up = dict(
        knee,
        hip=(2.119, 0.704, 0.717),
        R=knee["R"],
        body=(-7, 14, 27, 2),
        roll=-3,
        l=(0.119, 0.913, 0.495),
        r=(-0.044, 0.876, 0.491),
        look=(1, 5, 0),
    )
    step = dict(up, hip=(2.154, 0.841, 0.842), R=(1.935, 0.118, 0.567, -12, 32), body=(8, -6, 21, 1), roll=0)
    end = pose(
        hip=(2.112, 0.923, 0.873),
        L=knee["L"],
        R=(1.932, 0, 0.811, -12, 0),
        body=(1, -4, 11, 0),
        l=(0.079, 1.18, 0.356),
        r=(-0.065, 1.18, 0.361),
        cup=0.66,
        curl=(28, 29),
    )
    sequence = spline(
        (0, start),
        (3, load),
        (5, reach),
        (7, plant),
        (11, leap),
        (15, grab),
        (18, brace),
        (21, land),
        (27, skid),
        (33, stop),
        (41, prop),
        (51, knee),
        (60, up),
        (65, step),
        (72, end),
    )

    def sample(t):
        p = sequence(t)
        if 38 <= t <= 58:
            p = dict(p, kneel=0.171 if keep else 0.071)
        return p

    return sample


def fielding(add, ready, keeper, take, tuck):
    add("turn_left", 14, pivot(1))
    add("turn_right", 14, pivot(-1))
    add("run_stop", 23, decelerate(ready))
    idle_variations(add)
    for keep in (False, True):
        sample = dive(keeper if keep else ready, keep)
        prefix = "keep_take_" if keep else "dive_"
        add(prefix + "L", 72, sample, False, "grab", 15)
        add(prefix + "R", 72, lambda t: reflect(sample(t)), False, "grab", 15)
    receives(add, ready, keeper, take, tuck)
    throws(add, tuck)


def receives(add, ready, keeper, take, tuck):
    load = dict(
        keeper,
        hip=(-0.074, 0.515, 0.042),
        body=(-8, 7, 39, -5),
        l=(0.061, 0.388, 0.592),
        r=(-0.166, 0.386, 0.571),
    )
    step = dict(load, hip=(0.032, 0.612, 0.121), L=(0.411, 0.048, 0.223, 28, 11), body=(3, -8, 33, -1))
    catch = dict(take, hip=(0.107, 0.683, 0.206), L=(0.423, 0, 0.306, 24, 0), body=(-7, 5, 26, -3))
    absorb = dict(
        catch,
        hip=(0.079, 0.652, 0.175),
        body=(9, 21, 32, 1),
        l=(0.199, 0.767, 0.492),
        r=(0.056, 0.766, 0.523),
        curl=(27, 27),
    )
    return_step = dict(
        absorb, hip=(0.176, 0.759, 0.251), R=(-0.158, 0.069, 0.331, -13, 19), body=(4, -8, 24, 3)
    )
    finish = dict(
        take,
        hip=(0.177, 0.727, 0.306),
        L=catch["L"],
        R=(-0.13, 0, 0.384, -21, 0),
        l=(0.081, 0.838, 0.564),
        r=(-0.081, 0.841, 0.557),
    )
    add(
        "keep_take",
        40,
        spline(
            (0, keeper), (6, load), (11, step), (16, catch), (21, absorb), (30, return_step), (40, finish)
        ),
        False,
        "grab",
        16,
    )
    sweep = dict(
        take,
        hip=(0.073, 0.637, 0.017),
        body=(28, 45, 38, -5),
        look=(68, 26, 1),
        l=(0.532, 0.711, 0.471),
        r=(0.451, 0.707, 0.581),
        L=(0.359, 0.061, 0.025, 56, 23),
    )
    hit = dict(
        keeper,
        hip=(0.197, 0.573, -0.037),
        body=(42, 79, 54, 0),
        look=(78, 37, 0),
        l=(0.73, 0.556, -0.303),
        r=(0.749, 0.556, -0.139),
        L=(0.517, 0, -0.199, 73, 0),
        R=(-0.359, 0, 0.051, 13, 38),
    )
    follow = dict(
        hit,
        hip=(0.265, 0.546, -0.069),
        body=(59, 101, 56, 2),
        look=(89, 32, 0),
        l=(0.642, 0.452, -0.477),
        r=(0.683, 0.446, -0.302),
        R=(-0.221, 0.087, 0.108, 38, 34),
    )
    end = dict(
        hit,
        hip=(0.287, 0.781, 0.009),
        R=(0.082, 0, 0.181, 22, 0),
        body=(42, 46, 22, 1),
        look=(24, 7, 0),
        l=(0.435, 1.031, 0.213),
        r=(0.326, 1.044, 0.318),
    )
    retract = dict(mix(follow, end, 0.5), l=(0.717, 0.81, 0.014), r=(0.674, 0.793, 0.203))
    add(
        "keep_stump",
        32,
        spline((0, take), (6, sweep), (12, hit), (16, follow), (24, retract), (32, end)),
        False,
        "break",
        12,
    )
    for name in ("pickup_still", "pickup_run", "catch_run", "slide_stop"):
        ground(add, name, ready, tuck)


def ground(add, name, ready, tuck):
    still = name == "pickup_still"
    high = name == "catch_run"
    slide = name == "slide_stop"
    if still:
        start = ready
        step = dict(
            ready,
            hip=(-0.076, 0.748, 0.042),
            L=(0.241, 0.089, 0.268, 18, 5),
            body=(6, -14, 41, 3),
            l=(0.476, 0.816, 0.323),
            r=(-0.421, 0.571, 0.479),
        )
        plant = dict(
            ready,
            hip=(-0.019, 0.625, 0.131),
            L=(0.206, 0, 0.468, 16, 0),
            body=(-17, -5, 63, 9),
            l=(0.529, 0.855, 0.246),
            r=(-0.443, 0.433, 0.586),
            look=(-6, 43, 2),
        )
    else:
        start = run(0, 4.3, 22, "jog")
        step = run(6, 4.3, 22, "jog")
        plant = dict(
            step,
            pump=0,
            hip=(-0.051, 0.871 if high else 0.752, 1.477),
            R=(-0.164, 0, 1.512, -16, 0),
            L=(0.124, 0.148, 1.118, 9, 62),
            body=(13, -14, 14 if high else 45, 5),
            look=(0, -16 if high else 29, 0),
            l=(0.247, 1.347 if high else 0.925, 0.51),
            r=(-0.348, 1.228 if high else 0.571, 0.38),
        )
    z = 0.202 if still else 2.035
    pickup = dict(
        plant,
        hip=(-0.027, 0.477, z),
        body=(-16, -9, 87, 12),
        look=(-9, 58, 0),
        l=(0.558, 0.923, 0.162),
        r=(-0.246, 0.048, 0.595),
        curl=(13, 9),
        cup=0.38,
    )
    if not still:
        pickup.update(L=(0.162, 0, 2.446, 8, 0), R=(-0.164, 0, 1.512, -16, 47))
    if high:
        pickup.update(
            hip=(0.012, 0.898, z),
            body=(-11, 6, 12, -4),
            look=(1, -17, -2),
            l=(0.064, 1.562, 0.647),
            r=(-0.064, 1.562, 0.647),
            cup=0.83,
        )
    carry = dict(
        tuck,
        hip=(0.043, 0.789, z + 0.262),
        body=(1, -23, 33, 4),
        L=pickup["L"],
        R=(-0.217, 0.112, z - 0.243, -17, 54),
        l=(0.118, 1.023, 0.56),
        r=(-0.114, 0.968, 0.578),
        curl=(23, 38),
    )
    if high:
        carry.update(body=(7, 23, 16, 1), l=(0.164, 1.341, 0.431), r=(0.038, 1.355, 0.45))
    cross = dict(
        carry,
        hip=(0.027, 0.863, z + 0.513),
        R=(-0.149, 0, z + 0.829, -8, 0),
        body=(16, -31, 21, -4),
        l=(-0.057, 1.273, 0.41),
        r=(-0.19, 1.287, 0.366),
    )
    finish = dict(
        tuck,
        hip=(0, 0.907, z + 0.735),
        L=(0.19, 0, z + 0.651, 21, 0),
        R=cross["R"],
        body=(7, -14, 14, 1),
        l=(0.048, 1.256, 0.445),
        r=(-0.089, 1.244, 0.432),
    )
    if slide:
        lower = dict(
            pickup,
            hip=(0.006, 0.439, 1.946),
            L=(0.247, 0, 2.644, 26, -7),
            R=(-0.303, 0, 1.643, -68, 28),
            body=(-27, -13, 46, 4),
            l=(0.322, 0.638, 0.804),
            r=(-0.184, 0.486, 0.702),
        )
        grab = dict(
            lower,
            hip=(0, 0.201, 2.483),
            L=(0.248, 0, 3.313, 15, -14),
            R=(-0.347, 0, 2.238, -103, 26),
            body=(-20, -11, 79, 1),
            l=(0.073, 0.069, 0.813),
            r=(-0.067, 0.07, 0.809),
            cup=0.6,
        )
        skid = dict(
            grab,
            hip=(0.031, 0.203, 2.971),
            L=(0.279, 0, 3.801, 15, -14),
            R=(-0.316, 0, 2.726, -103, 26),
            body=(-22, -9, 56, 1),
            l=(0.077, 0.395, 0.728),
            r=(-0.064, 0.394, 0.727),
            curl=(25, 25),
        )
        turn = dict(
            skid,
            hip=(0.072, 0.342, 3.115),
            L=(0.292, 0, 3.752, 13, 0),
            R=(-0.272, 0, 2.777, -47, 44),
            body=(-17, 14, 43, -6),
            l=(0.444, 0.174, 0.483),
            r=(-0.203, 0.659, 0.421),
        )
        knee = dict(
            turn,
            hip=(0.122, 0.496, 3.298),
            R=(-0.158, 0, 2.865, -24, 57),
            body=(-12, 6, 34, 0),
            l=(0.396, 0.739, 0.528),
        )
        stand = dict(carry, hip=(0.16, 0.787, 3.622), L=knee["L"], R=(-0.121, 0.068, 3.218, -13, 41))
        finish.update(hip=(0.091, 0.914, 3.832), L=knee["L"], R=(-0.123, 0, 3.951, -8, 0))
        add(
            name,
            58,
            spline(
                (0, start),
                (6, step),
                (11, plant),
                (15, lower),
                (20, grab),
                (27, skid),
                (34, turn),
                (41, knee),
                (50, stand),
                (58, finish),
            ),
            False,
            "grab",
            20,
        )
    else:
        n = 40 if still else 32
        add(
            name,
            n,
            spline((0, start), (6, step), (11, plant), (16, pickup), (21, carry), (27, cross), (n, finish)),
            False,
            "grab",
            16,
        )


def throws(add, tuck):
    for under in (False, True):
        gather = dict(
            tuck,
            hip=(-0.089, 0.891, -0.028),
            body=(-19, -36, 11, 3),
            look=(0, 4, 0),
            l=(-0.153, 1.29, 0.313),
            r=(-0.247, 1.287, 0.249),
            L=(0.117, 0.119, 0.117, 4, 9),
            R=(-0.144, 0, -0.025, -42, 0),
            curl=(21, 41),
        )
        cock = dict(
            gather,
            hip=(-0.043, 0.852, 0.216),
            body=(-41, -68, -4, -5),
            L=(0.092, 0, 0.724, 3, 0),
            l=(0.041, 1.639, 0.619),
            r=(-0.422, 1.739, -0.381),
        )
        drive = dict(
            cock,
            hip=(0.016, 0.877, 0.389),
            body=(-21, -49, 4, -11),
            r=(-0.29, 1.924, -0.417),
            R=(-0.144, 0, -0.025, -31, 29),
            l=(0.209, 1.286, 0.417),
        )
        release = dict(
            drive,
            hip=(0.043, 0.896, 0.603),
            body=(8, 21, 18, -9),
            r=(-0.294, 1.835, 0.546),
            l=(0.331, 1.047, 0.113),
            R=(-0.144, 0, -0.025, -16, 48),
            curl=(31, 9),
        )
        thru = dict(
            release,
            hip=(0.079, 0.791, 0.857),
            body=(26, 58, 37, -7),
            r=(0.274, 1.054, 0.532),
            l=(0.466, 1.019, -0.154),
            R=(-0.155, 0.236, 0.309, 9, 52),
        )
        if under:
            cock.update(r=(-0.377, 0.815, -0.376), body=(-26, -41, 25, 3), l=(0.294, 1.413, 0.515))
            drive.update(body=(-14, -24, 32, 6), r=(-0.373, 0.573, 0.042))
            release.update(body=(7, 12, 24, 2), r=(-0.216, 0.977, 0.755))
            thru.update(body=(19, 37, 22, 0), r=(-0.096, 1.539, 0.76))
        step = dict(
            thru,
            hip=(0.058, 0.833, 1.169),
            body=(21, 39, 20, -4),
            R=(-0.076, 0, 1.446, 23, 0),
            L=(0.092, 0, 0.724, 3, 36),
            l=(0.398, 1.11, 0.084),
            r=(0.157, 1.302, 0.481) if under else (0.236, 0.974, 0.387),
        )
        end = dict(
            tuck,
            hip=(0.036, 0.921, 1.413),
            body=(8, 14, 12, 1),
            L=(0.217, 0, 1.371, 12, 0),
            R=step["R"],
            l=(0.292, 0.876, 0.271),
            r=(-0.242, 0.943, 0.361),
            look=(0, 0, 0),
        )
        add(
            "throw_under" if under else "throw_over",
            34,
            spline(
                (0, tuck),
                (5, gather),
                (11, cock),
                (14, drive),
                (17, release),
                (21, thru),
                (26, step),
                (30, dict(end, L=(0.114, 0.125, 1.215, 9, 29))),
                (34, end),
            ),
            False,
            "release",
            17,
        )
