[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/giandisruw/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/giandisruw/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
# Nonogram solver — make.fun nonogram-solver-01-run-20261202

One program, `main.ts`, that answers a set of 10 nonograms in a single run:
it reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt`
(`#` filled, `.` empty, one line per row). Node 22, standard library only,
no dependencies, no network, no wall-clock reads — the search is bounded by
a fixed count of line solves, never by time, so two executions write the
same bytes.

## How it works

- **Exact line solving.** Each row and column is solved exactly by
  forward/backward dynamic programming over block placements: every
  placement consistent with the known cells is weighed, and a cell is
  settled only when all placements agree. Solved lines are propagated to
  a fixed point over rows and columns.
- **Probing.** When propagation stalls, every unknown cell is tried both
  ways (with line solving on a copy). A value that contradicts is ruled
  out; the cells both trials agree on are set. This is repeated until a
  full pass moves nothing.
- **Search.** If probing stalls, depth-first search branches on the
  unresolved line with the fewest consistent placements — trying each
  placement of a short line in turn, or a single cell when a line has
  many placements — propagating and probing after every choice. The
  search is complete, so a solution is found whenever the work budget
  allows.
- **Deterministic budget.** Work is counted in line solves, with a fixed
  cap per puzzle by tier (20,000 for the 15–30 tiers, 150,000 for the
  40–50 tier, 50,000 for the 60–70 tier; worst case 580,000 line solves
  for the set), so one hard puzzle cannot starve the rest. If a puzzle's
  budget runs out, its line-solved partial grid is answered with the
  remaining unknown cells left empty, so every instance is still answered
  in the stated format.

## Practice results (kit practice set, official local grading)

`grade-local --driver process`: score **600,000** — i001–i006 solved
(1,000 points each), i007–i010 not solved within their work slice
(0 points each); answered 10/10, passed 1. Executions took 9.8 s and
10.1 s of the 60 s wall budget (slowest 17%, inside a third), and the
regrade reproduced the outputs byte for byte. The 60–70 practice puzzles
resist line solving, probing and the search above within the budget —
the kit's own reference solver (with probing) also fails them within a
2,000,000 line-solve budget — so the entry spends only a bounded slice
of work on each of them and banks the six smaller puzzles first.

## Local test

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Score the outputs with the kit checker at
`program/scorer/checker/check.mjs`, or grade end to end with:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

## License

MIT — see `LICENSE`.
