"""Measure follow-throughs in Mujtaba Junaid's cricket pose files (see CREDITS.md).

Run once to refresh the checked-in statistics. The animation bake itself is
offline. No frame rate, camera calibration or reliable depth in these files,
so measure only vertical motion against stroke phase and body size.
"""
import hashlib
import io
import json
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

import numpy as np
from scipy.ndimage import gaussian_filter1d

REV = "13dfd6db475fcf4f398d9cebd86c6450099b4d8c"
URL = f"https://codeload.github.com/MujtabaJunaid/Cricket-Shot-Pose-Estimation/zip/{REV}"
SHA256 = "1ff054f68e1743589dc5e8de12e82f7e0480a6500d9bd37abc79aef6cc35974b"
CACHE = Path(__file__).resolve().parents[2] / ".cache/cricket/poses.zip"
OUTPUT = Path(__file__).with_name("follow.json")


def measure(track):
    # MediaPipe normalizes x and y independently. Approximate broadcast
    # aspect only for the cut / hand separation checks, never for heights.
    p = track.reshape(len(track), 33, 3)[:, :, :2] * [16/9, 1]
    shoulder, elbow, glove, hip, ankle = (p[:, i:i+2].mean(1) for i in (11, 13, 15, 23, 27))
    size = (hip - shoulder)[:, 1]
    upright = (size > .045) & ((ankle - hip)[:, 1] > size * .45)
    valid = upright & (np.linalg.norm(p[:, 15] - p[:, 16], axis=1) < .76 * size)

    def step(v):
        return np.linalg.norm(np.diff(v, axis=0), axis=1) / np.maximum(.001, (size[1:] + size[:-1])/2)

    # Broadcast cuts and detection jumping to the bowler are common.
    continuous = valid[1:] & valid[:-1] & (step(hip) < .46) & (step(glove-hip) < 1.04) & (step(shoulder-hip) < .55)
    best, longest = None, 0
    for span in np.split(np.arange(len(p)), np.flatnonzero(~continuous) + 1):
        if len(span) < 6:
            continue
        height = np.stack([(hip - joint)[span, 1] for joint in (glove, elbow)], axis=1)
        height = gaussian_filter1d(height, .68, axis=0) / np.median(size[span])
        y = height[:, 0]
        low = y.argmin()
        high = low + y[low:].argmax()
        if high - low < max(4, longest) or y[high] - y[low] < .7 or y[high] < 1.05:
            continue
        if np.diff(y[low:high+1]).min() < -.15 or y[high] > 2.45:
            continue
        longest = high - low
        phase = np.linspace(low, high, 13)
        best = [np.interp(phase, np.arange(len(y)), joint) for joint in height.T]
    return best


def main():
    if CACHE.exists():
        data = CACHE.read_bytes()
    else:
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        with urlopen(URL, timeout=60) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError(f"Check {CACHE} before regenerating")
    if not CACHE.exists():
        CACHE.write_bytes(data)
    groups, seen = {}, set()
    with ZipFile(io.BytesIO(data)) as archive:
        for name in sorted(archive.namelist()):
            if "/data/processed/" not in name or not name.endswith(".npy"):
                continue
            group = groups.setdefault(Path(name).parent.name, [])
            raw = archive.read(name)
            key = hashlib.sha256(raw).digest()
            if key in seen:
                continue
            seen.add(key)
            track = np.load(io.BytesIO(raw), allow_pickle=False)
            sample = measure(track)
            if sample is not None:
                group.append(sample)
    result = {}
    for shot, samples in groups.items():
        print(shot, len(samples))
        if len(samples) >= 6:
            wrists, elbows = np.median(samples, axis=0).round(4).tolist()
            result[shot] = dict(count=len(samples), wrists=wrists, elbows=elbows)
    OUTPUT.write_text(json.dumps(result, indent="\t") + "\n")


if __name__ == "__main__":
    main()
