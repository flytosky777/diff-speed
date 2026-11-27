[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/flytosky777/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/flytosky777/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# Faster makefun-diff

A make.fun entry for
[diff-speed-01-run-20261126](https://make.fun/bounty/diff-speed-01-run-20261126):
a faster drop-in for makefun-diff 1.0.0 that returns exactly the same patch
for every input.

## How it works

`run(input)` in `solve.js` computes makefun-diff's patch of `{ old, new }`:

- Lines are interned to integer ids once per case (two lines are equal exactly
  when their code units match, newline included).
- Common prefix, then common suffix, then Myers's greedy search on what is
  left — each diagonal keeping the path reaching furthest into the old text,
  the deletion winning when deletion and insertion reach the same point, no
  edge diagonal pruned, every run of equal lines followed to its end. The
  search is rewritten on the integer ids with `Int32Array` V tables (one
  snapshot per `d`, for the backtrack) and zero allocation in the D loop, so
  the edit script it finds is the reference's own.
- The patch is built from the runs with the reference's hunk rule: 3 kept
  lines of context, runs at most 6 kept lines apart sharing a hunk, deletions
  before insertions, `%` after a line that ends its text with no newline.

## Verification

- `grade-local` on the practice set: 4/4 cases identical to makefun-diff
  1.0.0.
- 3,445 fuzz cases against the baseline, byte for byte identical: edge cases
  (empty texts, no trailing newline, CRLF, `\r`-only), 3,000 small
  tie-break-stress cases, 300 medium mostly-similar texts, 104 cases drawn
  from the competition's own generator, and adversarial cases (5,000-line
  repeated runs grown/shrunk, swapped blocks, identical and wholly different
  texts).
- `main.ts` run twice on the practice set writes byte-identical
  `/output/answers.json`.
- Practice-set CPU time is about 2.5x the house baseline's (solve only,
  median over repeated runs).
