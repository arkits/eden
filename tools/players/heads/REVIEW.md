# Head review log

I compared the reference, studio, and hard-sun frames from the decoded GLB. The studio grid reads across each row. The first row shows front, three-quarter and profile. The second shows back, blink and open jaw. The last shows smile, effort and the cap correction. The hard-sun strip shows the four resting views. Review images are under `tools/out/renders/heads/`, outside version control.

## Round 1

- The lower bridge made a sharp turn on A, B, C and E. I had applied the interpolation factor to the sum of the image coordinates. I moved the landmark onto the segment between the eyes and tip and adjusted the nasal root.
- The neck folded behind the jaw. The narrow base and projecting ears made the faces look even thinner. I retucked the helices, relaxed the neck attachment and increased the throat radius.
- The eyes looked startled and pale, with too much exposed sclera. I lowered the upper lid, increased limbal coverage and darkened the corners. Only the lower teeth were visible in the open mouth, so I moved the upper incisors down.
- Adjacent tiles overlapped and low sample noise made whiskers difficult to assess. I separated the framing and enabled CPU denoising on the closer passes.

## Round 2

- Large dark strips broke up the hair in direct sun, especially on B and D. The silver tips on H picked up as solid white patches. I reduced strand density and width, varied the tip cut, aligned the surface normals, and broke up the underlayer at the temple. I added a separate normal map for the comb direction.
- Some tufts crossed the ear or bunched up at the crown. I shortened the locks along the ear and changed the distribution over the scalp.
- The cut at the bottom of the preview showed a jagged row of triangles. The framing plane now clips the neck consistently.

## Round 3

- A second dark hairline and a sharp nape were still apparent on the short cuts. I matched the skin shadow and scattered roots to the root curve, then graduated the fade over the sides.
- The back of the neck showed a stretched swirl. I replaced the sine-shaped sampling patch with a reflected strip of actual neck skin and added small horizontal variations.
- B needed individual loops. D needed more lateral motion in the waves. I adjusted their guides separately and relaxed the angular tip of the nose and chin.
- Some distant hat vertices on G and H were more than 4 mm from the simplified skull. I moved the compressed underlayer closer to the scalp.

## Round 4

- The neck patch echoed the folds in the source in a mirror pattern. I separated the high-frequency detail from the underlying tone and changed the nape sampling.
- Several temples retained dark strands below the new crop, particularly C and F. I feathered the coverage, reduced the card density in B’s curls, and repacked the colour and normal maps with a single WebP encoding.
- I added explicit MikkTSpace tangents to each normal-mapped primitive. This removed the validator warnings about runtime tangent generation.

## Round 5

- A narrow bright border remained at the UV cut across the neck, especially visible in the rear sunlight shots. The previous change improved the stretching but left the line. I extended colour outside the chart **before** unsharp masking and attenuated the low-frequency adjustment around the nape.
- A and G still had a second edge along the fade. I matched the roots to the individual skin swatch and extended the transition through the sideburns. I also lowered B’s most prominent loops, thinned the flyaways and compressed D’s longer nape together with its underlayer in the hat pose.
- The profile tips were too sharp. I softened the supratip and adjusted the eye aperture and spacing of the mouth edges.

## Round 6

- The nape seam and floating nape cards are gone in the new back and hat views. B’s shorter curls sit closer to the head. The three-quarter comparisons still show a thin dark line on the short cuts.
- I rendered A with the bare skin, with the crop only, with just the cards, and with the full hair stack. The edge appeared on the crop by itself. I tapered the crop coverage into the existing skin shadow on A, E and G and moved the shortest locks down within the fade. The other five heads are unchanged.

## Focused checks after round 6

- The temple marks on the three short cuts improved. In a rear view with the cap, the compressed hair was still lifting the shortest tufts on A. I kept those tips in the original fade below the cap.
- I compared the three levels of detail on A, B, F and H. The coarsest version lost the eye aperture and held the lips slightly parted at rest. I locked a subset of the corresponding hm08 rim vertices before simplification, allowed about 140 more triangles on the far face and preserved colour through the transparent portion of the close crop for the far opaque material.
- I tested the exported skin weights by turning A and F through 61 degrees to one side and 49 degrees to the other with a counter-rotated gaze. In a separate test I assembled the collar, A in the cap, B in the helmet and H in the umpire hat from the other packed models. These are integration samples with the assets present at the time of review.

## Final inspection

- The distant lip gap closed and the lids retained their shape on the four inspected heads. Two far-level vertices with collapsed UV triangles returned zero tangents. The packer now completes their orthogonal basis from the vertex normal. The exported GLB validates without errors or warnings.
- The largest measured hat offset across all 24 meshes is 3.481 mm on A at LOD2. The sampled headwear has no obvious penetration, and the collar hides the neck base.
- At 600 px the reference pairs are still distinguishable. Hair is the largest difference, particularly B’s crown, the straighter margins on F and H and the abrupt change to a solid crop at long range. The eyes have a more uniform opening and fewer moving highlights than the photos. The angle of the jaw, lower lip and nose profile sometimes drift from the reference. The backs of the heads and necks are inferred from the supplied views. The open mouth has a simplified dental arch and tongue. No independent blind likeness test has been run.
