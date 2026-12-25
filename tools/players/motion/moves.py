"""Clips that need no key poses: gaits held to a speed, and people standing about."""
import sys, os, time, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from lib import *
def path(speed, n, start=None):
    """Hold a speed, or build up to it over the first second or so."""
    v = np.full(n, float(speed)) if start is None else start + (speed - start) * np.clip(np.arange(n) / 38, 0, 1)
    z = np.concatenate([[0], np.cumsum(v[:-1])]) / 30
    r = np.stack([np.zeros(n), z], -1).astype("f4")
    f = torch.arange(0, n, 1)
    return [Root2DConstraintSet(kim.model().skeleton, f, torch.tensor(r), global_root_heading=torch.tensor([[1.0, 0.0]]).repeat(n, 1))]
GAIT = {
 "walk": (1.55, 110, "A person walks forward at a relaxed, confident pace with arms swinging naturally."),
 "jog": (3.6, 100, "A person jogs forward at an easy athletic pace."),
 "sprint": ((5.8, 3.4), 120, "A person sprints forward in a straight line with long powerful strides, pumping the arms, chest up, head up and looking ahead."),
 "bowl_run": (0, 120, "A person runs forward fast and steadily in a straight line, body tall and upright, head up, looking ahead."),
 "bat_run": ((5.3, 3.2), 120, "A person runs forward fast in a straight line, elbows bent, chest up, head up and looking ahead."),
 "celebrate_run": (4.8, 100, "A person runs forward joyfully with both arms spread wide out to the sides like an airplane, celebrating."),
 "bat_dejected": (1.2, 130, "A person walks forward slowly, dejected, head down, shoulders slumped, arms hanging."),
}
STAND = {
 "idle": (150, "A person stands relaxed in place, shifting weight slightly from one foot to the other, arms hanging by the sides."),
 "idle_2": (180, "A person stands in place with hands on hips, looking around calmly."),
 "idle_3": (150, "A person stands in place and claps the hands slowly in front of the chest to encourage teammates."),
 "ump_idle": (150, "A person stands still and upright with hands clasped together in front of the waist, watching."),
 "ready": (150, "An athlete stands in a low ready stance facing forward, knees bent, hands in front, shifting the weight between the feet, alert."),
 "bowl_follow_idle": (150, "A tired athlete stands with hands on hips, breathing heavily, looking forward."),
 "clap": (90, "A person stands and applauds, clapping the hands quickly in front of the chest."),
 "huddle": (150, "A person stands leaning forward with both arms stretched out to the sides at shoulder height, resting them around the shoulders of teammates in a huddle."),
 "disappoint": (120, "A person standing drops the head in disappointment, then looks down and shakes the head."),
 "hands_on_head": (120, "A person standing puts both hands on top of the head in disbelief, holds, then lowers them."),
 "celebrate_fist": (120, "A person standing punches the right fist up into the air in celebration, then pumps the fist again."),
 "celebrate_jump": (110, "A person jumps up high in the air with both arms raised in celebration, and lands."),
 "appeal": (120, "A person crouches slightly, throws both arms up in the air, shouting an appeal at the umpire, holding the arms raised."),
 "high_five": (100, "A person standing raises the right hand and gives a high five to someone in front."),
 "turn_left": (60, "A person standing in place turns to the left ninety degrees with quick steps."),
 "run_stop": (90, "A person running forward slows down quickly and comes to a stop, standing."),
 "drop": (100, "A person standing tries to catch a ball with both hands at the chest, fumbles, drops it, and looks down at the ground in frustration."),
}
if __name__ == "__main__":
    only = sys.argv[1:]
    for name, spec in [*GAIT.items(), *STAND.items()]:
        if only and name not in only: continue
        out = RAW / f"{name}.npz"
        if out.exists() and not only: continue
        t = time.time(); torch.manual_seed(hash_(name))
        if name in GAIT: v, n, p = spec; c = path(v[0], n, v[1]) if isinstance(v, tuple) else path(v, n) if v else []
        else: n, p = spec; c = []
        o = kim.model()(p, n, 35, num_samples=4 if name in GAIT and not c else 3, constraint_lst=c, return_numpy=True, post_processing=False, progress_bar=lambda x: x)
        o = dict(G=o["global_rot_mats"].astype("f4"), X=o["posed_joints"].astype("f4"), contacts=o["foot_contacts"])
        np.savez_compressed(out, **o); sheet(o, RAW / f"{name}.png", title=name); print(name, round(time.time() - t), flush=True)
