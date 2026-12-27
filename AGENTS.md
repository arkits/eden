# Working on Eden

## Finishing work

When the work is done, commit it and push to `main` on `origin`. You don't need to ask first.

- Vercel deploys every push to `main` to the live site, so push only finished work that passes the checks. Don't skip the Git hooks.
- Commit only your own changes. The working tree may hold someone else's unfinished work: leave it as it is, and tell the user what you left out.

## Ask before removing anything

- Don't remove or switch off anything that exists (a feature, model, network, clip, effect, trainer or test), and don't lower visual quality to gain speed, unless the user asked for that. If you think something should go, leave it in and tell the user why. "Improve" or "review" is not a request to remove.
- Don't change, retrain, remove or restore the neural networks (`neural.bin`, the code that runs it and its trainers) unless the user asks for it. The MANN pose network is kept in `tools/players/motion/` with its weights, trainer and tests, but the game doesn't run it. Whether it goes back in the game is the user's decision.

## Handing work to subagents

- A subagent that changes files works in its own worktree and commits there. It doesn't push or merge to `main`: the agent that started it reviews the work first, then finishes it as above.
- Each area of work gets its own commits, so the user can take or drop them one by one.
- Put these limits in the subagent's brief.
