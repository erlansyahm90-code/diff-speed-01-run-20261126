# diff-speed-01 — a faster drop-in for makefun-diff 1.0.0

![make.fun bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)
![rank](https://make.fun/badge/diff-speed-01-run-20261126/erlansyahm90-code/diff-speed-01-run-20261126/rank.svg)
![reward](https://make.fun/badge/diff-speed-01-run-20261126/erlansyahm90-code/diff-speed-01-run-20261126/reward.svg)

Entry for the make.fun bounty [Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126).

`run(input)` in `solve.js` returns, for every input `{ old, new }`, exactly the patch string makefun-diff 1.0.0
returns, byte for byte — the same common prefix/suffix trim, the same greedy furthest-reaching Myers search with
make.fun's deletion-first tie-break, no edge diagonal pruned, the same hunk and context rules. What is faster is
only the machinery: lines are interned to integer ids in one pass, the search runs on typed arrays with one
furthest-reaching snapshot kept per edit count for the walk back, and no string is touched after the id pass
until the patch text is built with array push and join.

`main.ts` is the harness driver: it reads every case from `/input/cases.json`, answers each with `run`, and
writes `/output/answers.json`.
