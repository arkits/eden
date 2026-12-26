"""Measure the keeper's preparatory shift and median lateral push-off.
See PLAYER_SPEC.md for the sources. No footage or individual dive tracks ship.
"""
import json
from zipfile import ZipFile

import numpy as np
from scipy.ndimage import gaussian_filter1d

from measure_field import HERE, fairford, source

REV = "84dacd525aa5cd53f1c0bc82d0559b5e28c3b694"
DIVES = f"https://codeload.github.com/rafaellmmonteiro/DataDivingGoalkeepers/zip/{REV}"


def dives():
    path = source(HERE.parents[1] / ".cache/cricket/dives.zip", DIVES,
                  "0bcf0e55980d5d2da8cc96beb7ebdb1b6d20186a8db3520d57a475b8d6fc74ea")
    trials = []
    with ZipFile(path) as archive:
        for name in archive.namelist():
            if "/trial (" not in name or not name.endswith(".csv"):
                continue
            rows = archive.read(name).splitlines()
            if rows[1] != b"400" or not rows[2].split(b",")[2].endswith(b":CentreOfMass"):
                continue
            try:
                com = np.loadtxt(rows[5:], delimiter=",", usecols=(2, 3, 4)) / 1000
            except ValueError:
                continue  # missing marker samples
            com = gaussian_filter1d(com, 6, axis=0)
            x = com[:, 0] * np.sign(com[-1, 0] - com[0, 0])
            speed = np.gradient(x) * 400
            peak = speed.argmax()
            if not 1.9 < speed[peak] < 5:
                continue
            start = max(0, peak - 180)
            low = start + com[start:peak+1, 2].argmin()
            if low >= 110 and low + 160 < len(x):
                # Align at the bottom of the load, from -250 to +400 ms.
                at = low + np.arange(-100, 161, 10)
                trials.append(x[at] - x[low])
    if len(trials) < 50:
        raise ValueError("Too few complete dives")
    return dict(trials=len(trials), travel=np.median(trials, axis=0).round(5).tolist())


def keeper():
    import cv2

    video, model = fairford()
    video.set(cv2.CAP_PROP_POS_FRAMES, 868)
    hips, widths = [], []
    for frame in range(868, 923):
        ok, image = video.read()
        if not ok:
            raise ValueError(f"Missing frame {frame}")
        _, _, _, pixels = model(image, [[0, 82, 240, 556]])
        p = pixels[0]
        hips.append(p[11:13, :2].mean(0))
        widths.append(abs(p[5, 0] - p[6, 0]))
    video.release()
    # Rear view. Measure only the change in pelvis position while both
    # feet are planted. The keeper moves out of shot after frame 922.
    pos = gaussian_filter1d(np.array(hips, float), 3, axis=0)
    shift = (pos - pos[0]) / np.median(widths)
    return dict(shift=shift[::3, 0].round(5).tolist(), sink=shift[::3, 1].round(5).tolist())


if __name__ == "__main__":
    data = dives() | keeper()
    (HERE / "keeper.json").write_text(json.dumps(data, indent="\t") + "\n")
