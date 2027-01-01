/** A tall upright shape in the picture, such as a tree trunk, post or door frame. Measured in columns.
 * `lean` is how many columns it shifts sideways for each row down. */
export type Upright = { at: number; width: number; lean: number; score: number };

const LEANS = [-0.6, -0.45, -0.3, -0.15, 0, 0.15, 0.3, 0.45, 0.6];
/** How firmly an edge must run from top to bottom to count, from 0 to 1. */
const FIRM = 0.47;
/** Nearby trunks fill the whole height. Further ones stop where the ground or bushes begin, so a shorter stretch must be firmer. */
const STRETCHES = [{ tall: 1, firm: 0 }, { tall: 0.6, firm: 0.08 }];

/**
 * Finds upright shapes in a small grey picture, stored row by row from the top.
 * A trunk is two long edges close together, where the picture changes one way and then back the other.
 */
export function findUprights(light: Float32Array, cols: number, rows: number, minWidth: number, maxWidth: number): Upright[] {
  const slope = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    let total = 0;
    for (let x = 1; x < cols - 1; x++) {
      const s = light[y * cols + x + 1] - light[y * cols + x - 1];
      slope[y * cols + x] = s;
      total += Math.abs(s);
    }
    // Each row is judged against itself, so bright sky does not drown out dark undergrowth.
    const usual = total / cols + 0.008;
    for (let x = 0; x < cols; x++) slope[y * cols + x] = Math.max(-1, Math.min(1, slope[y * cols + x] / (usual * 1.6)));
  }

  const found: Upright[] = [];
  for (const { tall, firm } of STRETCHES) for (const lean of LEANS) {
    const deep = Math.round(rows * tall), enough = FIRM + firm;
    const edge = new Float32Array(cols);
    for (let x = 0; x < cols; x++) {
      let sum = 0, seen = 0;
      for (let y = 0; y < deep; y++) {
        const at = Math.round(x + (y - rows / 2) * lean);
        if (at < 1 || at >= cols - 1) continue;
        const r = y * cols + at;
        const here = slope[r], left = slope[r - 1], right = slope[r + 1];
        // Bark is rough, so let the edge wander by a column.
        sum += Math.abs(left) > Math.abs(here) ? left * 0.9 : Math.abs(right) > Math.abs(here) ? right * 0.9 : here;
        seen++;
      }
      edge[x] = seen > deep * 0.8 ? sum / seen : 0;
    }
    for (let a = 1; a < cols - minWidth; a++) {
      if (Math.abs(edge[a]) < enough) continue;
      for (let w = minWidth; w <= maxWidth && a + w < cols; w++) {
        const other = edge[a + w];
        if (other * edge[a] >= 0 || Math.abs(other) < enough) continue;
        // Dark trunks against light are far more common than pale ones, so prefer them slightly.
        const score = Math.min(Math.abs(edge[a]), Math.abs(other)) + (edge[a] < 0 ? 0.08 : 0) - Math.abs(lean) * 0.1 + tall * 0.1;
        if (standsOut(light, cols, rows, deep, a, w, lean)) found.push({ at: a + w / 2, width: w, lean, score });
        break;
      }
    }
  }
  found.sort((p, q) => q.score - p.score);
  const kept: Upright[] = [];
  for (const f of found) if (kept.every((k) => Math.abs(k.at - f.at) > (k.width + f.width) / 2 + 1)) kept.push(f);
  return kept;
}

/** A real trunk is mostly darker, or mostly lighter, than what is on either side of it. */
function standsOut(light: Float32Array, cols: number, rows: number, deep: number, from: number, width: number, lean: number) {
  let darker = 0, seen = 0;
  for (let y = 0; y < deep; y++) {
    const a = Math.round(from + (y - rows / 2) * lean), row = y * cols;
    if (a < 2 || a + width >= cols - 2) continue;
    let inside = 0;
    for (let x = a + 1; x < a + width; x++) inside += light[row + x];
    inside /= width - 1;
    const outside = (light[row + a - 2] + light[row + a + width + 2]) / 2;
    darker += Math.sign(outside - inside);
    seen++;
  }
  return seen > 0 && Math.abs(darker) / seen > 0.6;
}
