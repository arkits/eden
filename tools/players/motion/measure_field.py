"""Refresh the offline bowling and fielding curves. Sources and setup in PLAYER_SPEC.md."""
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

from cmu import SI, WORK, convert

HERE = Path(__file__).resolve().parent
VIDEO = "https://d34w7g4gy10iej.cloudfront.net/video/1506/DOD_102537635/DOD_102537635-1024x576-1769k.mp4"
MODEL = "rtmw3d-x_8xb64_cocktail14-384x288-b0a0eab7_20240626.onnx"
FILES = {
    "26_09": "9e37004de67649b0f00a2ca92703ffd67fd325f1d9acf3d34633c30ed2ceb578",
    "33_01": "40502573e4ee9fd533db2bc2ca24464b48851b2242cdf06370391e6635dc068f",
    "34_01": "0f6054784bb483a0e17b42c79fbe4f717c9b779688bc687ea30f06950f2d89e0",
    "141_11": "e085f21cf05671d527d0670de8f775e2986ee5bd2c9f9041bef695cfbd52f075",
}


def source(path, url, digest):
    if path.exists():
        data = path.read_bytes()
    else:
        with urlopen(url, timeout=60) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected file at {path}")
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return path


def fairford():
    import cv2
    from rtmlib import RTMPose3d

    path = source(HERE.parents[1] / ".cache/cricket/raf.mp4", VIDEO,
                  "8164b6dba2754a1ae466e37216b77d963a4f938607a58fe7d915591b719a8e1c")
    model = RTMPose3d(str(Path.home() / ".cache/rtmlib/hub/checkpoints" / MODEL))
    return cv2.VideoCapture(str(path)), model


def bowling():
    import cv2

    video, model = fairford()
    video.set(cv2.CAP_PROP_POS_FRAMES, 1455)
    frames = np.arange(1455, 1504)
    poses = []
    for frame in frames:
        ok, image = video.read()
        if not ok:
            raise ValueError(f"Missing frame {frame}")
        # Track the bowler across the pan, avoiding the stationary umpire.
        x = np.interp(frame, [1455, 1460, 1464, 1470, 1476, 1483, 1490, 1503],
                      [605, 704, 735, 727, 700, 740, 795, 820])
        _, _, _, pixels = model(image, [[x - 180, 96, x + 180, 625]])
        poses.append(pixels[0, :13, :2])
    video.release()
    p = np.array(poses)

    def angle(v):
        return np.degrees(np.unwrap(np.arctan2(-v[:, 0], -v[:, 1])))

    lean = angle(p[:, 5:7].mean(1) - p[:, 11:13].mean(1))
    guide = angle(p[:, 9] - p[:, 5])
    # The ball hand is blurred across the vertical. Bridge that interval
    # from the last clear backswing to the first clear follow-through.
    valid = (frames <= 1476) | (frames >= 1482)
    sweep = angle((p[:, 10] - p[:, 6])[valid])
    # More than 180 degrees pass during the gap. Unwrap around release.
    sweep[frames[valid] >= 1482] += 360
    sweep = PchipInterpolator(np.r_[frames[frames <= 1476], 1479, frames[frames >= 1482]],
                              np.insert(sweep, 22, 360.))(frames) - 360
    return dict(lean=gaussian_filter1d(lean, 1.2), guide=gaussian_filter1d(guide, 1.1),
                delivery=gaussian_filter1d(sweep, .65))


def fielding():
    takes = {}
    for name, digest in FILES.items():
        source(WORK / "cmu" / f"{name}.bvh", f"https://codewelt.com/dl/cmuconvert-mb2/{name}.bvh", digest)
        takes[name] = convert(name)

    # Peak forward reach at two-handed receptions, in cmu.convert's 60 Hz
    # clock. Measure the give relative to the chest, independent of ball size.
    catches = []
    for name, peaks in (("33_01", [100, 213, 557, 681, 798, 918, 1072]),
                        ("34_01", [45, 161, 292, 629, 854, 989]), ("141_11", [86, 237])):
        g, x = takes[name]
        wrists = x[:, [SI["LeftHand"], SI["RightHand"]]].mean(1)
        shoulders = x[:, [SI["LeftArm"], SI["RightArm"]]].mean(1)
        reach = ((wrists - shoulders) * g[:, SI["Chest"], :, 2]).sum(1)
        for peak in peaks:
            catches.append(reach[peak] - reach[peak:peak+16])
    give = gaussian_filter1d(np.median(catches, axis=0), .85)
    _, x = takes["26_09"]
    axis = x[:, [SI["LeftArm"], SI["RightArm"]]].mean(1) - x[:, SI["Hips"]]
    bend = np.degrees(np.arctan2(np.hypot(axis[:, 0], axis[:, 2]), axis[:, 1]))
    result = dict(give=give - give[0], pickup=bend[141:190:2])
    # Use the elevation and elbow flexion of the throwing arm. Eden
    # supplies the lateral aim and the exact ball position at release.
    for name, take, release in (("under", "33_01", 145), ("over", "141_11", 268)):
        _, x = takes[take]
        a, e, h = (x[release-24:release+31, SI["Right" + part]] for part in ("Arm", "ForeArm", "Hand"))
        v = h - a
        result[name] = np.degrees(np.unwrap(np.arctan2(v[:, 2], v[:, 1])))
        result[name + "Flex"] = np.degrees(np.arctan2(np.linalg.norm(np.cross(e-a, h-e), axis=1),
                                                      ((e-a) * (h-e)).sum(1)))
    return result


if __name__ == "__main__":
    data = bowling() | fielding()
    curves = {key: np.round(values.astype(float), 4).tolist() for key, values in data.items()}
    (HERE / "field.json").write_text(json.dumps(curves, indent="\t") + "\n")
