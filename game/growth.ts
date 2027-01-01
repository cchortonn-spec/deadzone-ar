/** A small grey picture, stored row by row. `from` is the direction its first column faces, in columns. */
export type Glimpse = { light: Float32Array; cols: number; rows: number; from: number };

/** Softens the picture and evens out its brightness, so tiny movements can be measured. */
function soften({ light, cols, rows }: Glimpse) {
  let soft = light;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(soft.length);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const row = y * cols;
      next[row + x] = (soft[row + Math.max(0, x - 1)] + 2 * soft[row + x] + soft[row + Math.min(cols - 1, x + 1)]) / 4;
    }
    soft = next;
  }
  const usual = soft.reduce((a, b) => a + b, 0) / soft.length + 0.02;
  return soft.map((v) => v / usual);
}

/**
 * How much bigger things look than in the last picture. Above 0 means walking forwards, below 0 means backing away.
 * Every spot should have moved by `slide + growth * (distance from the middle)`. This finds the best fit for both.
 */
export function growth(before: Glimpse, now: Glimpse) {
  const { cols, rows } = now;
  if (before.rows !== rows || before.cols !== cols) return 0;
  const old = soften(before), fresh = soften(now), middle = (cols - 1) / 2;
  let slide = 0, grow = 0;
  for (let pass = 0; pass < 4; pass++) {
    let aa = 1e-6, ab = 0, bb = 1e-3, at = 0, bt = 0;
    for (let y = 0; y < rows; y++) for (let x = 2; x < cols - 2; x++) {
      const out = x - middle, was = x + now.from - before.from - slide - grow * out, left = Math.floor(was);
      if (left < 1 || left >= cols - 2) continue;
      const row = y * cols, part = was - left;
      const value = old[row + left] * (1 - part) + old[row + left + 1] * part;
      const slope = (fresh[row + x + 1] - fresh[row + x - 1]) / 2, off = value - fresh[row + x];
      // Something that changed a lot, such as a leaf blowing past, should not outvote everything else.
      const trust = 1 / (1 + (off / 0.15) ** 2), a = slope, b = slope * out;
      aa += trust * a * a; ab += trust * a * b; bb += trust * b * b; at += trust * a * off; bt += trust * b * off;
    }
    const size = aa * bb - ab * ab;
    if (size <= 0) return 0;
    slide += (at * bb - bt * ab) / size;
    grow += (bt * aa - at * ab) / size;
  }
  return Math.abs(slide) > 8 || Math.abs(grow) > 0.3 ? 0 : grow;
}
