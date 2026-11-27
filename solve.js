// A faster drop-in for makefun-diff 1.0.0: run(input) returns exactly makefun-diff's
// patch of { old, new } as one JSON string, but without the reference's
// allocation-heavy path objects. The edit script is the spec's own: common
// prefix, then common suffix, then Myers's greedy search on what is left,
// each diagonal keeping the path reaching furthest into the old text, the
// deletion winning when deletion and insertion reach the same point, no edge
// diagonal pruned, every run of equal lines followed to its end. The search
// below is that rule rewritten on integer line ids with Int32Array V tables
// (one snapshot per d, for the backtrack) and zero allocation in the D loop.
//
// Lines are interned to integer ids once per case: two lines are equal exactly
// when their code units match, newline included, so the ids are a faithful
// equality. To keep interning cheap, lines are never re-materialised with
// their "\n": a text is split once and a line is identified by its bare
// content plus which map it came from (with-newline or final-line-without),
// and the patch writer rebuilds each emitted line from the bare part. The
// patch is then built from the runs with the reference's own hunk rule (3 kept
// lines of context, runs at most 6 kept lines apart sharing a hunk, deletions
// before insertions, "%" after a line that ends its text with no newline).

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** No path on a diagonal. */
const MISSING = -2;

/**
 * A text split on "\n": line i is parts[i] plus "\n" for i < last, and
 * parts[last] itself for i === last (only when it is not empty); count is the
 * number of lines (the empty text has none, "\n" has one, an empty line).
 */
function splitLines(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  return { parts, last, count: last + (parts[last] !== '' ? 1 : 0) };
}

/**
 * The runs of the edit script of oldIds into newIds: [{ kind, count }], in
 * order. The forward pass mirrors the reference exactly (same candidates, same
 * tie-break, same termination: the first d and diagonal to reach both ends);
 * the backtrack re-derives each step from the stored V tables with the same
 * comparison, so the runs are the reference's runs. V tables store x + 2 (0
 * means no path), so a fresh table is already all-missing and an out-of-range
 * read coerces to 0 the same way.
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  // V snapshots: Vs[d][j] is the furthest old position reached on diagonal
  // k = 2j - d after d edits and its snake, stored + 2 (0 when no path).
  const Vs = [];
  let v = new Int32Array(1);
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && a[x + 1] === b[y + 1]) {
    x++;
    y++;
  }
  v[0] = x + 2;
  Vs.push(v);
  if (x + 1 >= n && y + 1 >= m) return x >= 0 ? [{ kind: KEEP, count: x + 1 }] : [];
  const kEnd = n - m;
  let D = -1;
  let kF = 0;
  const maxD = n + m;
  outer: for (let d = 1; d <= maxD; d++) {
    v = new Int32Array(d + 1);
    const vp = Vs[d - 1];
    for (let j = 0, k = -d; j <= d; j++, k += 2) {
      const sd = vp[j - 1] | 0;
      const si = vp[j] | 0;
      let xx = MISSING;
      if (sd !== 0 && sd - 1 < n) xx = sd - 1;
      if (si !== 0 && si - 2 - k < m && si - 2 > xx) xx = si - 2;
      if (xx === MISSING) continue;
      let yy = xx - k;
      while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
        xx++;
        yy++;
      }
      v[j] = xx + 2;
      if (k === kEnd && xx + 1 >= n && yy + 1 >= m) {
        D = d;
        kF = k;
        Vs.push(v);
        break outer;
      }
    }
    Vs.push(v);
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Backtrack from (D, kF), re-deriving each step with the forward rule.
  const steps = new Array(D + 1);
  let k = kF;
  let xx = Vs[D][(kF + D) / 2] - 2;
  for (let d = D; d >= 1; d--) {
    const vp = Vs[d - 1];
    const j = (k + d) / 2;
    const sd = vp[j - 1] | 0;
    const si = vp[j] | 0;
    const byDel = sd !== 0 && sd - 1 < n ? sd - 1 : MISSING;
    const byIns = si !== 0 && si - 2 - k < m ? si - 2 : MISSING;
    let kind;
    let xPrev;
    if (byDel >= byIns) {
      kind = DELETE;
      xPrev = sd - 2;
      k = k - 1;
    } else {
      kind = INSERT;
      xPrev = si - 2;
      k = k + 1;
    }
    const xEdit = kind === DELETE ? xPrev + 1 : xPrev;
    steps[d] = { kind, snake: xx - xEdit };
    xx = xPrev;
  }
  steps[0] = { kind: KEEP, snake: xx + 1 };
  const runs = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  push(KEEP, steps[0].snake);
  for (let d = 1; d <= D; d++) {
    push(steps[d].kind, 1);
    push(KEEP, steps[d].snake);
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new (the header). */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aSplit = splitLines(input.old);
  const bSplit = splitLines(input.new);
  const aParts = aSplit.parts;
  const bParts = bSplit.parts;
  const aLast = aSplit.last;
  const bLast = bSplit.last;
  const n = aSplit.count;
  const m = bSplit.count;
  // Intern every distinct line once, across both texts: equal strings share an
  // id, and a line with "\n" never shares one with the same content without.
  const idsNl = new Map();
  const idsNoNl = new Map();
  const a = new Int32Array(n);
  const b = new Int32Array(m);
  let next = 0;
  for (let i = 0; i < n; i++) {
    const s = aParts[i];
    if (i < aLast) {
      let id = idsNl.get(s);
      if (id === undefined) {
        id = next++;
        idsNl.set(s, id);
      }
      a[i] = id;
    } else {
      let id = idsNoNl.get(s);
      if (id === undefined) {
        id = next++;
        idsNoNl.set(s, id);
      }
      a[i] = id;
    }
  }
  for (let i = 0; i < m; i++) {
    const s = bParts[i];
    if (i < bLast) {
      let id = idsNl.get(s);
      if (id === undefined) {
        id = next++;
        idsNl.set(s, id);
      }
      b[i] = id;
    } else {
      let id = idsNoNl.get(s);
      if (id === undefined) {
        id = next++;
        idsNoNl.set(s, id);
      }
      b[i] = id;
    }
  }
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  // A line as the patch writes it: its op, the line, a newline, and "%" on a
  // line of its own when it had none. Kept and deleted lines come from the
  // old text, inserted ones from the new text.
  const writtenA = (op, i) => (i < aLast ? `${op}${aParts[i]}\n` : `${op}${aParts[i]}\n%\n`);
  const writtenB = (op, i) => (i < bLast ? `${op}${bParts[i]}\n` : `${op}${bParts[i]}\n%\n`);
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(writtenA(KEEP, at));
      for (let i = 0; i < c.dels; i++) out.push(writtenA(DELETE, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(writtenB(INSERT, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(writtenA(KEEP, at));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
