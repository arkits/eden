"""Compare the retopologised outer panels to a tape around the rest body."""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
import numpy as np
from pattern import OUT, J, pattern, triangulate
from tailor import arm_axes, section, isolate, tape


def lengths(path=OUT):
    def read(kind):
        pat = pattern(kind)
        p = np.fromfile(path / (kind.capitalize() + ".POSITION"), "<f4").reshape(-1, 3)[:len(pat.p)]
        return pat, p.astype(float), triangulate(pat.f)

    shirt, s, st = read("shirt")
    pants, p, pt = read("trousers")
    arm = (s - J["upperarm_L"]) @ arm_axes().T

    def circumference(part, y):
        # Cauchy's formula for a tape taut over the hollows.
        h, r = tape(part)
        return 2 * np.pi * np.interp(y, h, r.mean(1))

    def length(edges):
        return np.linalg.norm(edges[:, 1] - edges[:, 0], axis=1).sum()

    def seam(points):
        return np.linalg.norm(np.diff(points, axis=0), axis=1).sum()

    for label, part, y, q, tri in [
        ("chest", "body", 1.300, s, st),
        ("waist", "body", 1.155, s, st),
        ("biceps", "arm", 0.130, arm, st),
        ("thigh", "leg", 0.740, p, pt),
        ("knee", "leg", 0.550, p, pt),
        ("calf", "leg", 0.400, p, pt),
    ]:
        edges = section(q, tri, y)
        if part == "arm":
            edges = edges[abs(edges[:, :, 0].mean(1)) < 0.092]
        else:
            edges = isolate(edges, part)
        yield label, circumference(part, y), length(edges)

    hem = [s[shirt.panels[k][0]] for k in ["front", "back"]]
    yield "shirt hem", circumference("body", np.mean(hem, axis=(0, 1))[1]), sum(map(seam, hem))
    yield "opening", None, np.mean([seam(p[pants.panels[k][0]]) for k in ["L", "R"]])
    sleeve = shirt.panels["L"][-1]
    gap = np.linalg.norm(J["forearm_L"] - J["upperarm_L"]) - arm[sleeve[:-1], 1].mean()
    yield "above elbow", None, gap


if __name__ == "__main__":
    for path in map(Path, sys.argv[1:] or [OUT]):
        print(path)
        print("cm             body     kit    ease")
        for name, body, kit in lengths(path):
            if body is not None:
                print(f"{name:12} {100*body:6.2f}  {100*kit:6.2f}  {100*(kit-body):6.2f}")
            else:
                print(f"{name:12}         {100*kit:6.2f}")
