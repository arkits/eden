# Photo mode

Photo mode is on the main menu, or at `?photo`. It puts players on any ground, poses them joint by joint, and takes a picture from wherever you fly the camera. Your scene is kept as you leave it.

- **Scene** picks the stadium, the teams and the time of day, who is there, and where the ball is.
- **Player** says who somebody is, what they wear, and where they stand.
- **Pose** starts from a moment of any animation, or from arms out. Sliders then turn each joint. The handles on the player do some of it by hand: drag the hands, the feet or the hips, and the diamond on the ground to turn them.
- **Camera** has the exact place and angle, the lens, the blur, and the shape and size of the picture.

| To                              | Mouse and keys                                                           | Touch                        |
| ------------------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| Look around                     | Drag                                                                     | One finger                   |
| Circle the chosen player        | Alt and drag                                                             | Turn on "Circles the player" |
| Slide                           | Right-drag, or Shift and drag                                            | Two fingers                  |
| Go closer or back               | Wheel                                                                    | Pinch                        |
| Fly                             | W, A, S and D, with Q for down and E for up. Shift is four times as fast |                              |
| Look at the chosen player       | F                                                                        |                              |
| Thirds lines, hide the controls | G, H                                                                     |                              |
| Undo and redo                   | Ctrl+Z, Ctrl+Shift+Z                                                     |                              |

**Save picture** gives a PNG of what is inside the frame. **Save scene** gives a JSON file, which **Open scene** reads again. Dropping the file on the page works too.

## Pictures of a scene file

With the dev server running, this draws a scene without opening a browser window:

```sh
node tools/scene.mjs http://localhost:5173 scene.json out.png 2560
```

## The file

Lengths are in metres and angles in degrees. The pitch runs along Z, with the striker's stumps at `z = 10.06` and the bowler's at `z = -10.06`. Y is up. A heading of 0 faces +Z, and 90 faces +X.

| Field                    | What it is                                                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `venue`, `time`, `sides` | The ground, `day` or `night`, and the two teams. Only their players and the umpires can be in the scene                                                                                |
| `crowd`                  | From 0 for quiet to 1 for wild                                                                                                                                                         |
| `people`                 | Everyone, in the order the ball and the camera count them, from 0                                                                                                                      |
| `ball`                   | `where` is `none`, `hand` (of the person at `by`) or `place` (at `x`, `y`, `z`)                                                                                                        |
| `camera`                 | Its place, `heading`, `tilt` (up is positive) and `roll`. `fov` is from the bottom of the picture to the top. `follow` is who stays sharp, or -1 to use `focus`, the metres to what is |

Each of the `people` has:

| Field                                    | What it is                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `who`                                    | A player, such as `ind-2`, or `umpire` or `umpire-leg`                                |
| `costume`, `bat`, `cap`, `dirt`, `sweat` | What they wear and hold. `costume` is `batter`, `fielder`, `keeper` or `umpire`       |
| `x`, `z`, `height`, `heading`            | Where they are. `height` is how far off the ground                                    |
| `clip`, `seconds`                        | The animation the pose starts from, and the moment in it. An empty `clip` is arms out |
| `ground`                                 | Keeps whatever part of them is lowest as high up as the clip has it                   |
| `grip`                                   | The bottom hand goes with the bat                                                     |
| `sliders`                                | What was added by hand, such as `"arm_L.elbow": 30`. Those left out are at 0          |

A batter in `bat_stance` has the toe of the bat on the turf, as in a match. With `ground` on it stays there as the sliders bring them down.

`L` and `R` are the player's own left and right. The sliders are listed in [`src/render/posing.ts`](../src/render/posing.ts), in the order they are applied.

Reading a scene back ignores `about` and `resolved`. The second is there for anyone working from the file alone: where each joint ended up in the world, and how each bone is turned from its parent as a quaternion `[x, y, z, w]`.

Anything left out or out of range takes its usual value, so a file can be written by hand with only the parts that matter.
