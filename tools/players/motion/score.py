"""What happens after the body moves: bat path, hands, loops, events. Frames are at 30 fps from the start of the clip.
Batting space: +Z towards the bowler, off side -X. A bat key is (frame, handle-to-toe, face normal)."""
import numpy as np
KEEP = dict(bowl_fast=2, walk=1, celebrate_run=1, jog=1, ready=2, idle=1)
def yaw(rows, deg):
    a = np.radians(deg); R = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
    return [(f, tuple(R @ np.array(x, float)), tuple(R @ np.array(z, float))) for f, x, z in rows]
TOP = ((-.08, .94, -.33), (-.55, -.35, -.75))
REST = ((-.10, -.96, .25), (.0, .25, .96))
SET = ((-.26, -.92, -.29), (-.1, -.3, .95))
back = [(0, *TOP), (4, (-.06, .97, -.22), (-.5, -.25, -.8))]
def end(f=36, over=(.45, .25, -.86)): return [(f, over, (-.1, -.9, -.35)), (f + 9, (.25, .8, .54), (.2, .5, -.84)), (f + 16, (-.1, .1, .99), (0, .99, -.1)), (f + 23, (-.14, -.8, .58), (0, .58, .8)), (62, *REST), (70, *REST)]
drive = back + [(8, (-.14, .32, -.94), (-.3, -.88, -.3)), (10, (-.08, -.52, -.85), (-.1, -.84, .53)), (12, (0, -.985, -.12), (0, -.12, .99)), (14, (0, -.72, .69), (0, .69, .72)), (17, (.02, .14, .99), (0, .99, -.14)), (20, (.18, .82, .54), (.1, .5, -.85)), (24, (.42, .5, -.75), (0, -.8, -.55))] + end()
loft = back + [(8, (-.14, .30, -.94), (-.3, -.88, -.3)), (10, (-.08, -.56, -.82), (-.1, -.8, .58)), (12, (0, -.96, .2), (0, .2, .97)), (14, (0, -.34, .94), (0, .94, .34)), (16, (.02, .72, .69), (0, .69, -.72)), (19, (.15, .96, -.2), (.1, -.2, -.97)), (24, (.42, .35, -.84), (0, -.9, -.4))] + end()
hold = lambda f: [(f + 10, (-.08, -.8, .58), (0, .58, .8)), (62, *REST), (70, *REST)]
block = back + [(8, (-.14, -.1, -.98), (-.2, -.95, .1)), (10, (-.06, -.74, -.67), (0, -.67, .74)), (12, (0, -.965, -.26), (0, -.26, .965)), (32, (0, -.965, -.24), (0, -.24, .97))] + hold(32)
# On the front foot the blade stays down beside the pad until the ball is dead.
smother = block[:5] + [(f, (0, -.965, -.26), (0, -.26, .965), (6, 2)) for f in (15, 18, 23, 28, 33, 38, 43)] + [(52, (-.05, -.96, .1), (0, .1, .99), (2, .6)), (62, *REST), (70, *REST)]
wrap = [(23, (.55, .32, -.77), (-.4, -.6, -.6)), (35, (.42, -.12, -.9), (-.5, -.8, -.1)), (45, (.75, .45, .4), (.3, .2, -.9)), (53, (.1, .05, .99), (.3, .9, -.1)), (62, *REST), (70, *REST)]
cut = [(0, *TOP), (6, (-.12, .92, -.37), (-.4, -.4, -.8)), (9, (-.42, .34, -.84), (-.55, -.7, .1)), (12, (-.88, -.08, -.46), (-.46, -.18, .87)), (14, (-.80, .0, .6), (.6, .1, .8)), (17, (.12, .22, .97), (.96, .2, -.16)), (20, (.62, .45, .62), (.6, .1, -.75))] + wrap
late = [(0, *TOP), (6, (-.12, .9, -.4), (-.4, -.4, -.8)), (9, (-.3, .2, -.93), (-.75, -.6, .1)), (12, (-.44, -.34, -.83), (-.88, -.05, .46)), (16, (-.82, -.3, .48), (.3, .4, .85)), (25, (-.55, -.25, .8), (.5, .6, .6)), (32, (-.5, -.35, .8), (.4, .7, .6)), (46, (-.2, -.75, .62), (.1, .6, .78)), (62, *REST), (70, *REST)]
pull = [(0, *TOP), (5, (-.2, .93, -.3), (-.4, -.35, -.8)), (8, (-.74, .5, -.45), (-.3, .3, .9)), (10, (-.96, .14, .24), (.24, .05, .97)), (12, (-.55, .04, .83), (.82, -.16, .55)), (14, (.36, .08, .93), (.92, 0, -.36)), (17, (.92, .24, -.1), (-.1, .1, -.98)), (20, (.78, .4, -.48), (-.3, -.3, -.9))] + wrap
hook = [(0, *TOP), (5, (-.2, .93, -.3), (-.4, -.35, -.8)), (8, (-.7, .62, -.36), (-.3, .3, .9)), (10, (-.92, .32, .24), (.24, .05, .97)), (12, (-.52, .24, .82), (.82, -.05, .55)), (14, (.36, .3, .88), (.9, 0, -.36)), (17, (.86, .42, -.2), (-.1, .1, -.98)), (20, (.7, .5, -.5), (-.3, -.3, -.9))] + wrap
sweep = [(0, *TOP), (5, (-.25, .9, -.35), (-.4, -.35, -.8)), (8, (-.72, .3, -.62), (-.5, -.2, .8)), (10, (-.93, -.28, .1), (.1, .0, .99)), (12, (-.42, -.42, .80), (.72, .2, .62)), (14, (.35, -.25, .9), (.9, .2, -.3)), (17, (.94, .05, .3), (.3, .2, -.93)), (23, (.5, .45, -.74), (-.3, -.5, -.8)), (33, (.5, .4, -.77), (-.3, -.5, -.8)), (44, (.6, .3, .74), (.3, .4, -.8)), (53, (.0, -.4, .92), (.1, .9, .4)), (62, *REST), (70, *REST)]
flick = back + [(8, (-.14, .15, -.97), (-.3, -.9, -.1)), (10, (-.1, -.7, -.7), (0, -.7, .7)), (12, (-.06, -.90, .42), (.4, .36, .84)), (14, (.18, -.45, .87), (.72, .66, .2)), (17, (.4, .2, .89), (.6, .65, -.45)), (23, (.45, .72, .5), (.5, .2, -.8)), (32, (.45, .75, .45), (.5, .2, -.8))] + [(44, (.2, .1, .97), (.1, .98, -.1)), (54, (-.1, -.7, .7), (0, .7, .7)), (62, *REST), (70, *REST)]
slog = [(0, *TOP), (6, (-.25, .88, -.4), (-.4, -.4, -.8)), (9, (-.55, .1, -.83), (-.4, -.7, .2)), (10.5, (-.45, -.62, -.62), (0, -.6, .7)), (12, (-.18, -.80, .57), (.35, .5, .78)), (14, (.16, .05, .98), (.6, .8, -.1)), (16, (.3, .78, .55), (.5, .3, -.8)), (19, (.42, .72, -.55), (0, -.6, -.8))] + wrap
up_ = (.08, .87, -.49), (-.5, -.4, -.75)
leave = [(0, *TOP), (12, *up_), (32, *up_), (42, (-.05, .75, .66), (0, .66, -.75)), (52, (-.1, -.2, .97), (0, .97, .2)), (62, *REST), (70, *REST)]
CLIPS = {}
def add(name, **k): CLIPS[name] = k
G = [(0, "bat", "bat")]
add("bat_stance", loop=(80, 90), whole=1, bat=[(0, *SET), (30, (-.24, -.90, -.36), SET[1]), (44, (-.22, -.86, -.46), (-.1, -.45, .88)), (58, (-.24, -.90, -.36), SET[1]), (89, *SET)], fingers=G)
add("bat_trigger", cut=(5, 21), fps=60, bat=[(0, *SET), (6, (-.24, -.35, -.9), (-.3, -.85, .3)), (11, (-.12, .55, -.83), (-.5, -.6, -.55)), (15, *TOP)], fingers=G)
for n, path, yw in (("drive_straight", drive, -3), ("drive_cover", drive, -24), ("drive_on", drive, 13), ("cut", cut, 0), ("pull", pull, 0), ("hook", hook, 0), ("sweep", sweep, 0), ("flick", flick, 0), ("loft_straight", loft, -4), ("loft_cover", loft, -26), ("slog_mid", slog, 0), ("defend_front", smother, -6), ("defend_back", block, 0), ("late_cut", late, 0), ("leave", leave, 0)):
    rows = [(f, *(yaw([(0, a, z)], yw * min(1, f / 8) * (1 if f < 26 else max(0, 1 - (f - 26) / 25)))[0][1:]), *how) for f, a, z, *how in path]
    add(n, bat=rows, event=("contact", 12), fps=60, fingers=G)
# Played off the keys in drawn.py. The body is drawn to suit, so these hold the bat and the hands more firmly before the ball. `finish`
# holds the end of the swing until recovery.py takes over.
def aimed(rows): return [(f, d, tuple(np.array(z) - np.dot(z, d) / np.dot(d, d) * np.array(d)), *how) for f, d, z, *how in rows]
SURE, FIRM = (3, 1), (10, 5)
def finish(f, d, z): return [(k, d, z, (1.2, .4)) for k in range(f, 71, 3)]
scoop = [(0, *TOP), (5, (-.25, .45, -.85), (-.4, -.8, -.4), SURE), (8.5, (-.1, -.55, -.35), (0, -.3, .9), SURE), (10.5, (-.06, -.30, .95), (0, .95, .30), SURE), (12, (-.05, .10, .99), (0, .99, -.10), FIRM), (13.5, (-.02, .52, .85), (0, .85, -.52), SURE), (16, (.04, .99, .12), (0, .12, -.99), SURE)] + finish(20, (.10, .97, -.22), (-.05, -.22, -.97))
ramp = [(0, *TOP), (2.5, (-.30, .93, -.22), (-.2, -.2, -.95), SURE), (5, (-.42, .90, -.05), (.05, .0, -.95), SURE), (7, (-.66, .66, .25), (.3, .5, -.78), SURE), (9, (-.72, .42, .38), (.3, .75, -.5), SURE), (12, (-.80, .10, .59), (-.05, .97, -.22), FIRM), (15, (-.78, .42, .46), (.1, .75, -.65), SURE)] + finish(19, (-.64, .70, .32), (.32, .62, -.70))
reverse = [(0, *TOP), (2, (-.12, .96, -.25), (-.6, -.15, -.75), SURE), (4, (.10, .96, -.26), (-.92, -.05, -.35), SURE), (6, (.48, .86, -.15), (-.78, .35, .5), SURE), (8, (.84, .42, .0), (-.25, .3, .9), SURE), (10, (.72, -.18, .66), (-.65, .05, .75), SURE), (12, (-.12, -.40, .91), (-.97, .2, -.05), FIRM), (14, (-.88, -.18, .42), (-.4, .2, -.9), SURE), (17, (-.82, .42, -.35), (.4, .1, -.9), SURE)] + finish(22, (-.50, .72, -.48), (.5, -.2, -.8))
switch = [(0, *TOP), (2, (-.12, .96, -.25), (-.6, -.15, -.75), SURE), (4, (.10, .96, -.26), (-.92, -.05, -.35), SURE), (6, (.48, .86, -.15), (-.78, .35, .5), SURE), (8, (.82, .52, .0), (-.25, .3, .9), SURE), (10, (.80, .0, .60), (-.6, .05, .8), SURE), (12, (-.12, -.30, .94), (-.97, .2, -.05), FIRM), (14, (-.88, .0, .42), (-.4, .2, -.9), SURE), (17, (-.80, .52, -.30), (.4, .1, -.9), SURE)] + finish(22, (-.45, .72, -.52), (.5, -.2, -.8))
for n, path in (("scoop", scoop), ("ramp", ramp), ("reverse_sweep", reverse), ("switch_hit", switch)): add(n, bat=aimed(path), hold=5, event=("contact", 12), fps=60, fingers=G)
add("bat_idle", loop=(110, 120), whole=1, erect=(0, 14), level=.6, resting=True, bat=[(0, *REST), (119, *REST)], fingers=G)
add("bat_fifty", bat=[(0, *REST), (12, (-.05, -.4, .91), (0, .91, .4)), (24, (.1, .75, .65), (0, .65, -.75)), (32, (.12, .97, .2), (0, .2, -.98)), (64, (.10, .97, .2), (0, .2, -.98)), (76, (.0, .6, .8), (0, .8, -.6)), (88, (-.08, -.5, .86), (0, .86, .5)), (99, *REST)], left=[(0, 0), (10, 0), (20, 1), (80, 1), (92, 0), (99, 0)], fingers=[(0, "bat", "bat"), (10, "bat", "bat"), (20, "bat", "fist"), (80, "bat", "relaxed"), (92, "bat", "bat")])
# After a four or a six the bat goes up in the left hand and the right makes the fist. Between the marked poses the
# wrist decides where the blade points, so those keys pull lightly.
UP = ((.22, .97, -.08), (.1, .1, -1), (1, .15)); LOOSE = (.12, .02); LOW = (.6, .1)
def fist(on, off, end): return dict(left=[(0, 0), (on, 0), (on + 6, 1), (off, 1), (end - 3, 0), (end, 0)], fingers=[(0, "bat", "bat"), (on, "bat", "bat"), (on + 6, "bat", "fist"), (off, "bat", "fist"), (end - 3, "bat", "bat")])
add("bat_roar", bat=[(0, *REST), (11, (.05, .1, .99), (0, .99, -.1), LOOSE), (19, *UP), (44, *UP), (56, (.2, -.6, .77), (.1, .77, .6), LOW), (66, (.2, -.6, .77), (.1, .77, .6), LOW), (87, *REST)], **fist(1, 62, 87))
add("bat_pump", bat=[(0, *REST), (12, (.1, -.85, .5), (.1, .5, .85), LOW), (32, (.1, -.85, .5), (.1, .5, .85), LOW), (54, (.1, -.85, .5), (.1, .5, .85), LOW), (75, *REST)], **fist(4, 54, 75))
add("bat_leap", bat=[(0, *REST), (14, (.1, -.2, .97), (0, .97, .2), LOOSE), (25, *UP), (72, *UP), (88, (0, -.3, .95), (0, .95, .3), LOOSE), (107, *REST)], still=.9, **fist(4, 86, 107))
add("bat_punch", event=("touch", 40), carry=1, tilt=.8, aim=(.05, -.92, .38, .6), choke=.05, fingers=[(0, "bat", "relaxed"), (14, "bat", "fist"), (52, "bat", "fist"), (70, "bat", "relaxed")])
add("bat_walk", src="walk", loop=(0, 0), gait=1, erect=(0, -20), carry=1, tilt=.8, aim=(.05, -.92, .38, .6), choke=.05, fingers=[(0, "bat", "relaxed")])
add("bat_bowled", bat=[(0, *TOP), (4, (-.1, .4, -.91), (-.3, -.85, -.3)), (7, (-.05, -.75, -.66), (0, -.66, .75)), (9, (0, -.94, .34), (0, .34, .94)), (13, (.02, -.35, .94), (0, .94, .35)), (22, (-.15, -.75, .64), (0, .64, .75)), (32, *SET), (80, *SET)], fingers=G)
add("bat_run", loop=(0, 0), gait=1, erect=(0, -7), carry=1, tilt=.35, aim=(-.30, -.10, 1, .7), choke=.10, still=1.6, fingers=[(0, "bat", "run")])
add("bat_dejected", loop=(0, 0), gait=1, carry=1, tilt=.8, aim=(.05, -.92, .38, .6), choke=.05, fingers=[(0, "bat", "relaxed")])
add("bat_slide", carry=1, tilt=.45, aim=(-.05, -.2, 1, .7), choke=.03, fingers=[(0, "bat", "relaxed")])
# Between the wickets: the bat in the left hand, its toe run along the grass and over the line.
RUNNING = (-.28, -.10, .95), (0, .99, .1), (.8, .1); GROUND = (6, .6)
one = [(0, "bat", "run")]
add("bat_run_in", event=("ground", 20), fps=30, left=[(0, 1)], fingers=one, bat=[(0, *RUNNING), (9, (-.15, -.45, .88), (0, .88, .45), (1.5, .2)), (17, (-.05, -.64, .77), (0, .77, .64), GROUND), (30, (-.02, -.66, .75), (0, .75, .66), GROUND), (39, (.05, -.80, .60), (0, .6, .8), LOW), (57, (.05, -.92, .38), (.1, .38, .92), LOW)])
add("bat_turn", event=("ground", 0), fps=30, unyaw=1, left=[(0, 1)], fingers=one, bat=[(f, (-.02, -.63, .77), (0, .77, .63), GROUND) for f in (0, 2, 4, 6, 8, 11)] + [(16, (0, -.75, .3), (0, .3, .75), LOOSE), (24, (.15, -.70, -.65), (0, .65, -.70), LOOSE)])
add("bat_backup", event=("ground", 4), fps=30, left=[(0, 1)], fingers=[(0, "bat", "relaxed")], bat=[(0, (.05, -.92, .2), (.1, .2, .92), LOW), (12, (.06, -.78, -.62), (0, -.62, .78), GROUND), (18, (.06, -.78, -.62), (0, -.62, .78), GROUND), (28, (.06, -.90, -.2), (0, -.2, .9), LOW), (45, (.05, -.92, .38), (.1, .38, .92), LOW), (72, (.05, -.92, .38), (.1, .38, .92), LOW)])
R1 = [(0, "relaxed", "relaxed")]; RUN = [(0, "run", "run")]
add("walk", loop=(0, 0), gait=1, erect=(0, -20), fingers=R1); add("jog", loop=(0, 0), gait=1, still=1.2, fingers=RUN); add("sprint", loop=(0, 0), gait=1, erect=(0, -10), still=1.8, fingers=RUN)
add("bowl_run", loop=(0, 0), gait=1, erect=(0, -7), still=1.6, fingers=[(0, "run", "ball")]); add("celebrate_run", loop=(0, 0), gait=1, still=1.4, fingers=[(0, "splay", "splay")])
add("bowl_fast", event=("release", 27), fps=60, still=.8, fingers=[(0, "run", "ball"), (18, "open", "ball"), (26, "relaxed", "ball"), (28, "relaxed", "open"), (40, "relaxed", "relaxed")])
add("bowl_spin", event=("release", 34), fps=60, still=.8, fingers=[(0, "relaxed", "ball"), (20, "open", "ball"), (33, "relaxed", "ball"), (35, "relaxed", "splay"), (48, "relaxed", "relaxed")])
add("bowl_follow_idle", loop=(80, 125), hang=(-3, 9, 24, 26), fingers=[(0, "relaxed", "relaxed")])
add("idle", loop=(80, 125), erect=(3, 20), hang=(-8, 7, 22, 24), fingers=R1); add("idle_2", loop=(100, 150), touch=True, fingers=[(0, "cup", "cup")]); add("idle_3", loop=(72, 72), fps=60, fingers=[(0, "clap", "clap")])
add("ump_idle", loop=(0, 0), whole=1, fps=60, tempo=.5, erect=(4, 22), fingers=[(0, "held", "hold")]); add("ump_notout", src="ump_idle", cut=(0, 60), erect=(4, 22), fingers=[(0, "held", "hold")]); add("ready_2", loop=(100, 110), whole=1, erect=(4, 24), fingers=[(0, "cup", "cup")]); add("ready", loop=(60, 120), erect=(0, 20), fingers=[(0, "open", "open")]); add("keep_crouch", loop=(90, 100), whole=1, erect=(6, 26), level=.9, fingers=[(0, "cup", "cup")])
add("turn_left", erect=(0, -9), cut=(27, 53), unyaw=1, fingers=R1); add("turn_right", src="turn_left", mirror=1, erect=(0, -9), cut=(27, 53), unyaw=1, fingers=R1)
add("run_stop", erect=(0, -9), cut=(18, 62), still=.9, fingers=[(0, "run", "run"), (30, "relaxed", "relaxed")])
CU = [(0, "open", "open"), (14, "cup", "cup"), (19, "ball", "ball"), (32, "cup", "cup")]
for n in ("dive_L", "keep_take_L"): add(n, event=("grab", 15), cup=1, free=1, fingers=CU); add(n[:-1] + "R", src=n, mirror=1, event=("grab", 15), cup=1, free=1, fingers=CU)
add("keep_take", level=.7, erect=(4, 6), event=("grab", 16), cup=1, fingers=CU); add("keep_stump", event=("break", 12), cup=1, fingers=[(0, "open", "open"), (6, "cup", "cup")])
add("catch_low", erect=(2, 14), event=("grab", 16), cup=1, fingers=CU); add("catch_high", event=("grab", 16), cup=1, fingers=CU); add("catch_run", event=("grab", 16), cup=1, still=1.2, fingers=CU)
add("keep_rise", fps=30, fingers=[(0, "cup", "ball"), (8, "open", "ball"), (999, "open", "ball")])
PK = [(0, "open", "open"), (14, "open", "cup"), (18, "relaxed", "ball"), (90, "relaxed", "ball")]
add("pickup_run", event=("grab", 16), still=1.2, fingers=PK); add("pickup_still", pick=2, event=("grab", 16), fingers=[(0, "open", "open"), (14, "cup", "cup"), (19, "cup", "ball"), (30, "relaxed", "ball")])
add("slide_stop", pick=2, event=("grab", 20), free=1, fingers=[(0, "open", "open"), (18, "open", "cup"), (23, "relaxed", "ball")])
add("throw_over", cut=(0, 24), event=("release", 17), fps=60, still=.7, fingers=[(0, "relaxed", "ball"), (8, "open", "ball"), (16, "relaxed", "ball"), (18, "relaxed", "open"), (30, "relaxed", "relaxed")]); add("throw_under", cut=(0, 33), event=("release", 17), fps=60, still=.7, fingers=[(0, "relaxed", "ball"), (16, "relaxed", "ball"), (18, "relaxed", "open"), (30, "relaxed", "relaxed")])
add("drop", cut=(16, 96), fingers=[(0, "cup", "cup"), (30, "open", "open"), (60, "relaxed", "relaxed")])
add("ump_out", erect=(2, 26), fingers=[(0, "held", "hold"), (12, "relaxed", "indicate"), (58, "relaxed", "indicate"), (76, "held", "hold")])
for n, end in (("ump_six", 73), ("ump_wide", 69), ("ump_noball", 69), ("ump_bye", 69), ("ump_four", 89)):
    left = "signal" if n in ("ump_six", "ump_wide") else "relaxed"
    add(n, erect=(2, 24), fingers=[(0, "held", "hold"), (12, left, "signal"), (end - 18, left, "signal"), (end, "held", "hold")])
add("ump_revoke", src="ump_idle", cut=(0, 49), erect=(4, 22), fingers=[(0, "held", "hold"), (12, "signal", "signal"), (32, "signal", "signal"), (48, "held", "hold")])
add("ump_tv", erect=(2, 24), fingers=[(0, "held", "hold"), (12, "indicate", "indicate"), (55, "indicate", "indicate"), (69, "held", "hold")])
add("appeal", fingers=[(0, "relaxed", "relaxed"), (10, "open", "point"), (80, "open", "point"), (95, "relaxed", "relaxed")]); add("celebrate_roar", fingers=[(0, "relaxed", "relaxed"), (8, "fist", "fist"), (999, "fist", "fist")]); add("celebrate_fist", erect=(0, -14), cut=(6, 120), fingers=[(0, "relaxed", "relaxed"), (10, "fist", "fist"), (999, "fist", "fist")])
add("appeal_turn", src="appeal", unyaw=1, fingers=CLIPS["appeal"]["fingers"])
add("celebrate_jump", cut=(5, 90), fingers=[(0, "fist", "fist")]); add("hands_on_head", cut=(5, 120), fingers=[(0, "relaxed", "relaxed"), (14, "flat", "flat"), (999, "flat", "flat")]); add("disappoint", cut=(32, 120), fingers=R1)
add("high_five", cut=(34, 96), event=("touch", 30), pair="meet", fingers=[(0, "relaxed", "relaxed"), (6, "relaxed", "open"), (999, "relaxed", "open")]); add("clap", erect=(0, -10), loop=(60, 60), fps=60, fingers=[(0, "clap", "clap")]); add("huddle", loop=(100, 110), whole=1, fingers=[(0, "open", "open")])
# At the rope. The ball reaches the hands in the air.
add("catch_leap_back", fps=30, event=("grab", 20), cup=1, free=1, fingers=[(0, "relaxed", "relaxed"), (11, "open", "open"), (17, "cup", "cup"), (22, "ball", "ball"), (40, "cup", "ball"), (47, "fist", "ball"), (78, "fist", "ball"), (90, "relaxed", "ball")])
add("rope_parry", fps=30, event=("touch", 20), fingers=[(0, "relaxed", "relaxed"), (12, "splay", "open"), (30, "splay", "open"), (48, "relaxed", "relaxed")])
add("rope_dive", fps=30, free=1, fingers=[(0, "run", "run"), (12, "open", "splay"), (34, "open", "open"), (41, "open", "fist"), (52, "flat", "flat"), (82, "flat", "flat"), (98, "relaxed", "relaxed")])
add("lie_ball_up", fps=30, free=1, fingers=[(0, "flat", "ball"), (82, "flat", "ball"), (98, "relaxed", "ball")])
add("kneel_roar", fps=30, fingers=[(0, "relaxed", "relaxed"), (12, "fist", "fist"), (56, "fist", "fist"), (68, "relaxed", "relaxed")])
# Two people. `pair` is where the other stands when they touch: metres to my left, metres in front and the turn from
# my facing. "meet" is worked out from my hand, for two who play the same clip face to face.
add("hug_front", fps=30, event=("touch", 26), pair=(0, .42, 180), fingers=[(0, "relaxed", "relaxed"), (12, "open", "open"), (26, "flat", "flat"), (50, "flat", "flat"), (62, "relaxed", "relaxed")])
add("hug_side", fps=30, event=("touch", 22), pair=(-.50, .16, 0), fingers=[(0, "relaxed", "relaxed"), (16, "relaxed", "open"), (23, "relaxed", "cup"), (54, "relaxed", "cup"), (66, "relaxed", "relaxed")])
add("back_pat", fps=30, event=("touch", 15), pair=(-.28, .62, 0), fingers=[(0, "relaxed", "relaxed"), (10, "relaxed", "flat"), (36, "relaxed", "flat"), (46, "relaxed", "relaxed")])
add("handshake", fps=30, event=("touch", 17), pair="meet", fingers=[(0, "relaxed", "relaxed"), (11, "relaxed", "open"), (17, "relaxed", "cup"), (40, "relaxed", "cup"), (45, "relaxed", "open"), (54, "relaxed", "relaxed")])
add("point_send_off", fps=30, fingers=[(0, "relaxed", "relaxed"), (7, "relaxed", "indicate"), (52, "relaxed", "indicate"), (62, "relaxed", "relaxed")])
add("fist_small", fps=30, fingers=[(0, "relaxed", "relaxed"), (7, "relaxed", "fist"), (30, "relaxed", "fist"), (42, "relaxed", "relaxed")])
