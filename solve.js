// A faster drop-in for makefun-diff 1.0.0: run(input) returns, for every input { old, new }, exactly the patch
// string makefun-diff 1.0.0 returns, byte for byte. The search is makefun-diff's own rule (the header of its
// index.js): the common prefix of lines kept, then the common suffix of the lines left; between them Myers's
// greedy furthest-reaching search, the deletion preferred when a deletion and an insertion reach the same
// point, no edge diagonal pruned, every snake followed fully, the first path to reach both ends the script.
// What is faster here is only the machinery: lines are interned to integer ids in one pass, the search runs on
// typed arrays with a snapshot of the furthest-reaching array kept per edit count for the walk back, and no
// string is touched after the id pass until the patch text is built.
//
// Lines: a text is cut after every "\n" (the only separator; a "\r" is part of its line), and a last line with
// no "\n" is a line too. Two lines are equal only as the same code units, the "\n" (or its absence) included:
// an id is the interned line body doubled, plus one when the line is a text's last line without its "\n".

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;
const FORMAT = 'makefun-diff/1';

/** A text split into its line bodies (parts between "\n"s), its line count, and the lines' ids. */
function splitIds(text, map) {
  const parts = text.split('\n');
  const np = parts.length;
  const count = np - 1 + (parts[np - 1] !== '' ? 1 : 0);
  const ids = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const s = parts[i];
    let b = map.get(s);
    if (b === undefined) {
      b = map.size;
      map.set(s, b);
    }
    ids[i] = b * 2 + (i < np - 1 ? 0 : 1);
  }
  return { parts, np, count, ids };
}

/**
 * The middle's edit runs, pushed onto `runs` as { kind, count }: Myers's greedy search over the id arrays
 * A[aOff .. aOff+aLen) and B[bOff .. bOff+bLen), positions kept as the reference keeps them (oldPos the last
 * old line consumed, -1 for none; a diagonal k = oldPos - newPos). One Int32Array snapshot of the furthest
 * oldPos per diagonal is kept per edit count d (the value -2 marks a diagonal no path reaches), and the walk
 * back re-derives each step's predecessor by the search's own choice rule, so the script is the reference's.
 */
function middleRuns(A, aOff, aLen, B, bOff, bLen, runs) {
  if (aLen === 0 && bLen === 0) return;
  const snaps = [];
  // d = 0: the snake from the first lines.
  let x = -1;
  let y = -1;
  while (x + 1 < aLen && y + 1 < bLen && A[aOff + x + 1] === B[bOff + y + 1]) {
    x++;
    y++;
  }
  if (x + 1 >= aLen && y + 1 >= bLen) {
    if (x + 1 > 0) runs.push({ kind: KEEP, count: x + 1 });
    return;
  }
  const v0 = new Int32Array(1);
  v0[0] = x;
  snaps.push(v0);
  let D = -1;
  let kEnd = 0;
  let xEnd = 0;
  outer: for (let d = 1; ; d++) {
    const prev = snaps[d - 1];
    const cur = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      const pDel = k - 1 >= 1 - d ? prev[k + d - 2] : -2;
      const pIns = k + 1 <= d - 1 ? prev[k + d] : -2;
      const canDel = pDel !== -2 && pDel + 1 < aLen;
      const canIns = pIns !== -2 && pIns - k < bLen;
      if (!canDel && !canIns) {
        cur[k + d] = -2;
        continue;
      }
      const byDel = canDel ? pDel + 1 : -2;
      const byIns = canIns ? pIns : -2;
      let cx = byDel >= byIns ? byDel : byIns;
      let cy = cx - k;
      while (cx + 1 < aLen && cy + 1 < bLen && A[aOff + cx + 1] === B[bOff + cy + 1]) {
        cx++;
        cy++;
      }
      cur[k + d] = cx;
      if (cx + 1 >= aLen && cy + 1 >= bLen) {
        D = d;
        kEnd = k;
        xEnd = cx;
        snaps.push(cur);
        break outer;
      }
    }
    snaps.push(cur);
  }
  // The walk back from (D, kEnd): each step's snake, then its one edit, back to the d = 0 snake.
  const rev = [];
  let bx = xEnd;
  let bk = kEnd;
  for (let d = D; d >= 1; d--) {
    const prev = snaps[d - 1];
    const pDel = bk - 1 >= 1 - d ? prev[bk + d - 2] : -2;
    const pIns = bk + 1 <= d - 1 ? prev[bk + d] : -2;
    const canDel = pDel !== -2 && pDel + 1 < aLen;
    const canIns = pIns !== -2 && pIns - bk < bLen;
    const byDel = canDel ? pDel + 1 : -2;
    const byIns = canIns ? pIns : -2;
    let xMove;
    let kind;
    if (byDel >= byIns) {
      xMove = byDel;
      kind = DELETE;
    } else {
      xMove = byIns;
      kind = INSERT;
    }
    const snake = bx - xMove;
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind, count: 1 });
    if (kind === DELETE) {
      bx = pDel;
      bk -= 1;
    } else {
      bx = pIns;
      bk += 1;
    }
  }
  if (bx + 1 > 0) rev.push({ kind: KEEP, count: bx + 1 });
  for (let i = rev.length - 1; i >= 0; i--) runs.push(rev[i]);
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: its patch of the two texts, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const A = splitIds(input.old, map);
  const B = splitIds(input.new, map);
  const n = A.count;
  const m = B.count;
  const aIds = A.ids;
  const bIds = B.ids;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  middleRuns(aIds, prefix, n - prefix - suffix, bIds, prefix, m - prefix - suffix, runs);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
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
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined && h.length > 0 ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // A line as the patch writes it: its op, the line, and "%" on a line of its own when it had no "\n".
  const aParts = A.parts;
  const aLast = A.np - 1;
  const bParts = B.parts;
  const bLast = B.np - 1;
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(at < aLast ? `=${aParts[at]}\n` : `=${aParts[at]}\n%\n`);
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        out.push(idx < aLast ? `-${aParts[idx]}\n` : `-${aParts[idx]}\n%\n`);
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        out.push(idx < bLast ? `+${bParts[idx]}\n` : `+${bParts[idx]}\n%\n`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(at < aLast ? `=${aParts[at]}\n` : `=${aParts[at]}\n%\n`);
  }
  return out.join('');
}
