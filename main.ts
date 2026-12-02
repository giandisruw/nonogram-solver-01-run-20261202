// Nonogram solver — original implementation written for make.fun
// nonogram-solver-01-run-20261202.
//
// Strategy: exact line solving by forward/backward dynamic programming over
// block placements (every placement consistent with the known cells is
// weighed; a cell is settled only when all placements agree), propagated to
// a fixed point over rows and columns, then probing (each unknown cell tried
// both ways; a value that contradicts is ruled out), then depth-first search
// that branches on the unresolved line with the fewest consistent placements,
// trying each placement of a short line in turn, or a single cell when a line
// has many placements — propagating and probing after every choice. The
// search is complete, so a solution is found whenever the work budget allows.
//
// Determinism: the program never reads the wall clock, the environment (other
// than the input/output directory overrides, as the kit's starter does), or
// any randomness. Work is bounded by a fixed count of line solves, never by
// time, so two executions write the same bytes. If the work budget is ever
// exhausted on a puzzle, the line-solved partial grid is answered with its
// remaining unknown cells left empty, so every instance is still answered in
// the stated format.
//
// Usage (as the grader runs it): node /bot/main.ts reads /input/<id>/puzzle.txt
// and writes /output/<id>/solution.txt. Locally:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budget, counted in exact line solves. Each puzzle gets its own slice,
// sized by its tier, so one hard puzzle cannot starve the rest: the small
// tiers need only hundreds of line solves on the practice set, the 40-50
// tier tens of thousands, and the 60-70 tier gets a bounded shot each (they
// resist line solving, probing and search within any affordable budget on
// the practice draw, so their slice is deliberately small). The worst-case
// total is 4 x 20,000 + 2 x 150,000 + 4 x 50,000 = 580,000 line solves.
function capFor(puzzle) {
  const m = Math.max(puzzle.width, puzzle.height);
  if (m <= 30) return 20000;
  if (m <= 55) return 150000;
  return 50000;
}

const MAXL = 128; // longest line the solver supports (puzzles are at most 70)

// Branch on a whole line only when it has at most this many consistent
// placements; a line with more is left to single-cell branching.
const PLACEMENT_CAP = 8;

// Reusable scratch for the line solver (single-threaded, never re-entered).
const scratch = {
  fwd: new Uint8Array((MAXL + 1) * (MAXL + 1)),
  bwd: new Uint8Array((MAXL + 1) * (MAXL + 2)),
  emptyBefore: new Int32Array(MAXL + 1),
  filledBefore: new Int32Array(MAXL + 1),
  canEmpty: new Uint8Array(MAXL),
  diff: new Int32Array(MAXL + 1),
};

/**
 * Solve one line exactly. `cells` holds the line's known cells (length L),
 * `clue` its block lengths. Writes the settled values into `out` (known cells
 * pass through unchanged) and returns false when no placement fits.
 */
function solveLine(cells, L, clue, out) {
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const { fwd, bwd, emptyBefore, filledBefore, canEmpty, diff } = scratch;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (cells[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (cells[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;

  // fwd[j * W1 + i]: blocks 0..j-1 fit inside cells [0, i).
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const row = j * W1;
    const prev = (j - 1) * W1;
    fwd[row] = 0; // j >= 1 blocks cannot fit in zero cells (never written below)
    for (let i = 1; i <= L; i++) {
      // Cell i-1 left empty.
      let ok = fwd[row + i - 1] === 1 && cells[i - 1] !== FILLED;
      if (!ok) {
        // Block j-1 ends at i, occupying [s, i).
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && cells[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[row + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  // bwd[j * W2 + i]: blocks j..k-1 fit inside cells [i, L).
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const row = j * W2;
    const next = (j + 1) * W2;
    bwd[row + L] = 0; // j < k blocks cannot fit in zero cells (never written below)
    for (let i = L - 1; i >= 0; i--) {
      // Cell i left empty.
      let ok = cells[i] !== FILLED && bwd[row + i + 1] === 1;
      if (!ok) {
        // Block j starts at i, occupying [i, e).
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && cells[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[row + i] = ok ? 1 : 0;
    }
  }

  // A cell can be empty when some split of the blocks fits around it.
  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  // A cell can be filled when some block placement covers it (difference array).
  for (let c = 0; c <= L; c++) diff[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && cells[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && cells[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      diff[s]++;
      diff[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += diff[c];
    const canFill = run > 0;
    const empty = canEmpty[c] === 1;
    if (!canFill && !empty) return false;
    if (cells[c] !== UNKNOWN) {
      out[c] = cells[c];
    } else {
      out[c] = canFill && empty ? UNKNOWN : canFill ? FILLED : EMPTY;
    }
  }
  return true;
}

/** The block lengths of one solved line of cells. */
function lineClue(cells) {
  const out = [];
  let n = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) n++;
    else if (n > 0) {
      out.push(n);
      n = 0;
    }
  }
  if (n > 0) out.push(n);
  return out;
}

const sameClue = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Whether a fully known grid satisfies every clue. */
function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const line = new Int8Array(Math.max(W, H));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) line[x] = grid[y * W + x];
    if (!sameClue(lineClue(line.subarray(0, W)), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) line[y] = grid[y * W + x];
    if (!sameClue(lineClue(line.subarray(0, H)), cols[x])) return false;
  }
  return true;
}

// Scratch line buffers reused by propagation (never re-entered).
const lineBuf = new Int8Array(MAXL);
const lineOut = new Int8Array(MAXL);

/**
 * Line-solve to a fixed point, changing `grid` in place. Returns 'solved',
 * 'stuck' or 'contradiction'. `work` counts line solves against the budget;
 * running out returns 'stuck' with work.exhausted set. `rowDirty`/`colDirty`
 * name the lines that may have new deductions (all of them by default); a
 * caller that changed only a few cells passes only the lines through them,
 * since the grid was already at a fixed point before the change.
 */
function propagate(puzzle, grid, work, rowDirtyArg = null, colDirtyArg = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = rowDirtyArg ?? new Uint8Array(H).fill(1);
  const colDirty = colDirtyArg ?? new Uint8Array(W).fill(1);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        lineBuf[x] = grid[y * W + x];
        if (lineBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.used > work.budget) {
        work.exhausted = true;
        return 'stuck';
      }
      if (!solveLine(lineBuf, W, rows[y], lineOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (lineOut[x] !== lineBuf[x]) {
          grid[y * W + x] = lineOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        lineBuf[y] = grid[y * W + x];
        if (lineBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.used > work.budget) {
        work.exhausted = true;
        return 'stuck';
      }
      if (!solveLine(lineBuf, H, cols[x], lineOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (lineOut[y] !== lineBuf[y]) {
          grid[y * W + x] = lineOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

/**
 * Every placement of one line's blocks consistent with its known cells, as
 * arrays of block start positions, stopping after `cap` placements. A
 * placement must cover every known filled cell and put no block on a known
 * empty cell.
 */
function enumeratePlacements(cells, L, clue, cap) {
  const filledBefore = new Int32Array(L + 1);
  const emptyBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i] + (cells[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (cells[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const out = [];
  const starts = [];
  const rec = (j, pos) => {
    if (out.length >= cap) return;
    if (j === clue.length) {
      // pos == L + 1 when the last block ends exactly at L: no cells remain.
      if (pos > L || noFilled(pos, L)) out.push(starts.slice());
      return;
    }
    const len = clue[j];
    let rest = 0;
    for (let t = j + 1; t < clue.length; t++) rest += clue[t] + 1;
    for (let s = pos; s + len + rest <= L; s++) {
      if (s + len < L && cells[s + len] === FILLED) continue; // separator must be empty
      if (!noFilled(pos, s)) continue; // gap cells are empty in this placement
      if (!noEmpty(s, s + len)) continue; // no known empty cell inside a block
      starts.push(s);
      rec(j + 1, s + len + 1);
      starts.pop();
      if (out.length >= cap) return;
    }
  };
  rec(0, 0);
  return out;
}

/** Copy one line of `grid` into a scratch buffer (row or column). */
function readLine(grid, W, isRow, index, L, buf) {
  if (isRow) {
    for (let i = 0; i < L; i++) buf[i] = grid[index * W + i];
  } else {
    for (let i = 0; i < L; i++) buf[i] = grid[i * W + index];
  }
}

/** Write one placement (block starts) into a line of `grid`. */
function applyPlacement(grid, W, isRow, index, L, clue, starts) {
  if (isRow) {
    for (let i = 0; i < L; i++) grid[index * W + i] = EMPTY;
    for (let j = 0; j < clue.length; j++) {
      for (let i = 0; i < clue[j]; i++) grid[index * W + starts[j] + i] = FILLED;
    }
  } else {
    for (let i = 0; i < L; i++) grid[i * W + index] = EMPTY;
    for (let j = 0; j < clue.length; j++) {
      for (let i = 0; i < clue[j]; i++) grid[(starts[j] + i) * W + index] = FILLED;
    }
  }
}

/**
 * Pick the branch line: the unresolved line (row or column) with the fewest
 * consistent placements. Ties go to rows first, then the lowest index, so the
 * choice is deterministic. Returns null when a line has no placement (which
 * propagation would already have reported as a contradiction).
 */
function chooseBranch(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const buf = new Int8Array(MAXL);
  let best = null;
  const consider = (isRow, index, L, clue) => {
    let unknown = 0;
    for (let i = 0; i < L; i++) if (buf[i] === UNKNOWN) unknown++;
    if (unknown === 0) return;
    // Enumerate one past the cap: a count at or below the cap is then exact,
    // while a count above it means "many" (single-cell branch instead).
    const placements = enumeratePlacements(buf, L, clue, PLACEMENT_CAP + 1);
    if (placements.length === 0) {
      best = { bad: true };
      return;
    }
    // Fewest placements first; ties go to the line with fewest unknown cells,
    // then rows before columns, then the lowest index — all deterministic.
    if (
      !best ||
      best.bad ||
      placements.length < best.placements.length ||
      (placements.length === best.placements.length && unknown < best.unknown)
    ) {
      best = { bad: false, isRow, index, L, clue, placements, unknown };
    }
  };
  for (let y = 0; y < H && !(best && best.bad); y++) {
    readLine(grid, W, true, y, W, buf);
    consider(true, y, W, rows[y]);
  }
  for (let x = 0; x < W && !(best && best.bad); x++) {
    readLine(grid, W, false, x, H, buf);
    consider(false, x, H, cols[x]);
  }
  return best;
}

/** Line solving with one cell set, on a copy: the copy and its status. */
function trial(puzzle, grid, cell, value, work) {
  const { width: W, height: H } = puzzle;
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  return { grid: g, status: propagate(puzzle, g, work, dr, dc) };
}

/**
 * Probing on `grid` (changed in place): line solving, then each unknown cell
 * tried filled and empty. A value that contradicts is ruled out (the other
 * value's trial grid is adopted); the cells both trials agree on are set;
 * a trial that solves is the answer. Repeats until a full pass moves nothing.
 * Returns 'solved', 'stuck' or 'contradiction'.
 */
function probe(puzzle, grid, work, rowDirty = null, colDirty = null) {
  const { width: W } = puzzle;
  let status = propagate(puzzle, grid, work, rowDirty, colDirty);
  if (status !== 'stuck' || work.exhausted) return status;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work.exhausted) return 'stuck';
      const a = trial(puzzle, grid, cell, FILLED, work);
      if (a.status === 'solved') {
        grid.set(a.grid);
        return 'solved';
      }
      const b = trial(puzzle, grid, cell, EMPTY, work);
      if (work.exhausted) return 'stuck';
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return 'solved';
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        moved = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        moved = true;
      } else {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          moved = true;
          status = propagate(puzzle, grid, work);
          if (status !== 'stuck' || work.exhausted) return status;
        }
      }
    }
  }
  return 'stuck';
}

/** Depth-first search for a solution grid, or null when the budget runs out. */
function search(puzzle, work) {
  const { width: W, height: H } = puzzle;
  const visit = (grid, dirtyRows, dirtyCols) => {
    if (work.exhausted) return null;
    const status = probe(puzzle, grid, work, dirtyRows, dirtyCols);
    if (work.exhausted || status === 'contradiction') return null;
    if (status === 'solved') return grid;
    const branch = chooseBranch(puzzle, grid);
    if (!branch || branch.bad) return null;
    if (branch.placements.length <= PLACEMENT_CAP) {
      // Branch on the whole line, one consistent placement at a time.
      for (const starts of branch.placements) {
        const next = grid.slice();
        applyPlacement(next, W, branch.isRow, branch.index, branch.L, branch.clue, starts);
        const dr = new Uint8Array(H);
        const dc = new Uint8Array(W);
        if (branch.isRow) {
          for (let x = 0; x < branch.L; x++) if (next[branch.index * W + x] !== grid[branch.index * W + x]) dc[x] = 1;
        } else {
          for (let y = 0; y < branch.L; y++) if (next[y * W + branch.index] !== grid[y * W + branch.index]) dr[y] = 1;
        }
        const found = visit(next, dr, dc);
        if (found) return found;
        if (work.exhausted) return null;
      }
      return null;
    }
    // The line has many placements: branch on a single unknown cell instead.
    const buf = new Int8Array(MAXL);
    readLine(grid, W, branch.isRow, branch.index, branch.L, buf);
    let cell = -1;
    for (let i = 0; i < branch.L; i++) {
      if (buf[i] === UNKNOWN) {
        cell = branch.isRow ? branch.index * W + i : i * W + branch.index;
        break;
      }
    }
    for (const value of [FILLED, EMPTY]) {
      const next = grid.slice();
      next[cell] = value;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[(cell / W) | 0] = 1;
      dc[cell % W] = 1;
      const found = visit(next, dr, dc);
      if (found) return found;
      if (work.exhausted) return null;
    }
    return null;
  };
  return visit(new Int8Array(W * H), null, null);
}

/** Solve one puzzle; always returns a grid (best effort when the budget ends). */
function solvePuzzle(puzzle, work) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  // Best-effort fallback: the root line-solved grid, unknowns left empty.
  const fallback = grid.slice();
  propagate(puzzle, fallback, { used: 0, budget: Infinity, exhausted: false });
  const found = work.exhausted ? null : search(puzzle, work);
  return found ?? fallback;
}

/** Parse puzzle.txt: "<width> <height>", then row clues, then column clues. */
function readPuzzle(text) {
  const lines = text.split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const work = { used: 0, budget: 0, exhausted: false };
for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  work.budget = work.used + capFor(puzzle);
  work.exhausted = false;
  const grid = solvePuzzle(puzzle, work);
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out.join('\n') + '\n');
}
