/** A jolt smaller than this is just an unsteady hand, and bigger than the second is the phone being shaken. Metres per second squared. */
const SOFTEST = 1.2, HARDEST = 16;
/** Milliseconds between steps, from a fast run to a careful creep. */
const QUICKEST = 270, SLOWEST = 1150;
const GRAVITY = 9.81;

/** Counts footsteps from the small bounce each one gives the phone. */
export class Steps {
  private down: [number, number, number] | null = null;
  private soft = 0; private softer = 0;
  private top = 0; private bottom = 0; private rising = true;
  private clock = 0; private last = -Infinity;
  private inRow = 0; private saved = 0;

  /**
   * Takes one reading and returns how many metres were just walked, usually 0.
   * `force` is the phone's acceleration with gravity left in, and `turning` is how fast it is being turned in degrees a second.
   */
  feel(force: [number, number, number], turning: number, ms: number) {
    this.clock += ms;
    this.down ??= [...force];
    const slow = Math.min(1, ms / 500);
    this.down = this.down.map((d, i) => d + (force[i] - d) * slow) as [number, number, number];
    const size = Math.hypot(...this.down) || 1;
    // Only up and down movement counts. iPhones report gravity the opposite way to Android, which cancels out here.
    const up = force.reduce((sum, f, i) => sum + (f * this.down![i]) / size, 0) - GRAVITY;
    // Smoothing hides the buzz from the gun's vibration.
    const blend = 1 - Math.exp(-ms / 45);
    this.soft += (up - this.soft) * blend;
    this.softer += (this.soft - this.softer) * blend;
    return this.peak(this.softer, turning);
  }

  /** Spots the top of each bounce, once it has clearly started to fall again. */
  private peak(up: number, turning: number) {
    if (this.rising) {
      if (up > this.top) this.top = up;
      if (this.top - up < SOFTEST) return 0;
      const height = this.top - this.bottom;
      this.rising = false;
      this.bottom = up;
      return this.step(height, turning);
    }
    if (up < this.bottom) this.bottom = up;
    if (up - this.bottom >= SOFTEST) { this.rising = true; this.top = up; }
    return 0;
  }

  private step(height: number, turning: number) {
    const gap = this.clock - this.last;
    this.last = this.clock;
    // Swinging the phone round to aim also bounces it.
    if (height > HARDEST || gap < QUICKEST || turning > 110) { this.inRow = 0; this.saved = 0; return 0; }
    this.inRow = gap > SLOWEST ? 1 : this.inRow + 1;
    // A bigger bounce means a longer stride.
    const stride = Math.min(0.95, 0.46 * height ** 0.25);
    // One bounce alone could be anything, so the first is only counted once a second follows in rhythm.
    if (this.inRow < 2) { this.saved = stride; return 0; }
    const walked = stride + this.saved;
    this.saved = 0;
    return walked;
  }
}
