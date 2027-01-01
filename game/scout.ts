import * as THREE from "three";
import { type Glimpse, growth } from "./growth";
import { findUprights } from "./trunks";

const { degToRad, clamp, lerp } = THREE.MathUtils;

/** Something tall a zombie can hide behind. Found in the camera picture, or a tree in the drawn woods. */
export type Cover = {
  /** Where it stands on the ground, in metres from where the game began. */
  x: number; z: number;
  /** Direction and apparent width from where the player is now, in radians. */
  yaw: number; width: number;
  /** Metres away from the player now. */
  dist: number;
  lean: number;
  /** 0 to 1. It counts as real once it has been seen a few times. */
  sure: number;
  /** Milliseconds until another zombie may use it. */
  rest: number;
};

/** How unsure the spot is, as variances in square metres. Walking past a tree shows how far away it really is. */
type Seen = Cover & { xx: number; xz: number; zz: number };
type Spot = { x: number; z: number };

export type Mood = { sky: THREE.Color; ground: THREE.Color; haze: THREE.Color; light: number };

export const MOST = 40;
const LOOK_EVERY = 200;
const STEP = 0.5, ROWS = 20, TOP = 15, DROP = 1.55, FINE = 4;
const SURE = 0.6;
/** A phone camera sees about this many degrees along its longer side. */
const LENS = 66;
/** A typical trunk is about this many metres wide, so how wide it looks gives a rough idea of how far away it is. */
const GIRTH = 0.4;
/** No trunk is thinner or fatter than this, which rules out silly distances. */
const THIN = 0.15, FAT = 1.1;
/** Trees further than this from the player are forgotten, so new ones can take their place. */
const FAR = 24;
/** How unsure a sighting is, and how much a tree may appear to drift between looks, in radians. */
const BLUR = 0.015, DRIFT = 0.01;

/** Updates the direction and distance of everything from where the player now stands. */
export function measure(covers: Cover[], me: Spot) {
  for (const c of covers) {
    const dist = Math.max(0.3, Math.hypot(c.x - me.x, c.z - me.z));
    c.width = Math.min(0.6, (c.width * c.dist) / dist);
    c.dist = dist;
    c.yaw = Math.atan2(c.x - me.x, me.z - c.z);
  }
}

export const around = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** The angle of view that makes zombies turn at exactly the same speed as the camera picture behind them. */
export function cameraFov(video: HTMLVideoElement, width: number, height: number) {
  const long = Math.tan(degToRad(LENS / 2)), wide = video.videoWidth > video.videoHeight;
  const ratio = video.videoHeight / video.videoWidth;
  const tall = wide ? long * ratio : long, across = wide ? long : long / ratio;
  // The picture fills the screen and the overflow is cut off, so only part of its height may show.
  return 2 * Math.atan(Math.min(tall, (across * height) / width)) * THREE.MathUtils.RAD2DEG;
}

/** Studies the camera picture a few times a second to find trees and match the lighting. */
export class Scout {
  covers: Seen[] = [];
  /** True while the picture is shrinking, which means the player is backing away. */
  backing = false;
  mood: Mood = { sky: new THREE.Color("#8a938c"), ground: new THREE.Color("#4a4438"), haze: new THREE.Color("#7c857c"), light: 0.45 };
  private canvas = document.createElement("canvas");
  private pen = this.canvas.getContext("2d", { willReadFrequently: true })!;
  private wait = 0;
  private heading = 0;
  private fresh = true;
  private last: Glimpse | null = null;
  private sinceLast = 0;
  private trend = 0;

  /** Returns true when the list of trees may have changed. */
  look(video: HTMLVideoElement, camera: THREE.PerspectiveCamera, heading: number, ms: number, me: Spot) {
    const turned = Math.abs(around(heading - this.heading)) / ms;
    this.heading = heading;
    this.wait -= ms;
    this.sinceLast += ms;
    for (const c of this.covers) c.rest -= ms;
    // The picture smears during a fast turn and lags behind the motion sensor.
    if (this.wait > 0 || turned > 0.0012 || video.readyState < 2 || !video.videoWidth) return false;
    this.wait = LOOK_EVERY;

    const H = Math.round(Math.sqrt(20000 / camera.aspect)), W = Math.round(H * camera.aspect);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
    const w = video.videoWidth * scale, h = video.videoHeight * scale;
    this.pen.drawImage(video, (W - w) / 2, (H - h) / 2, w, h);
    const { data } = this.pen.getImageData(0, 0, W, H);

    this.readMood(data, W, H);
    const tall = Math.tan(degToRad(camera.fov / 2)), across = tall * camera.aspect;
    const cols = Math.floor((Math.atan(across) * 2 * THREE.MathUtils.RAD2DEG * 0.96) / STEP);
    const from = heading - degToRad((cols * STEP) / 2);
    const turn = camera.quaternion.clone().invert(), ray = new THREE.Vector3();
    const light = new Float32Array(cols * ROWS);
    let rows = 0;
    // Straightens the picture, so a tilted phone still sees upright trees as upright.
    for (let r = 0; r < ROWS; r++) {
      let missing = 0;
      for (let c = 0; c < cols; c++) {
        const yaw = from + degToRad(c * STEP);
        let sum = 0;
        // Averaging a few heights blurs out leaves but leaves upright trunks sharp.
        for (let s = 0; s < FINE; s++) {
          const pitch = degToRad(TOP - (r + (s + 0.5) / FINE - 0.5) * DROP);
          ray.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).applyQuaternion(turn);
          const x = Math.round((0.5 + (0.5 * ray.x) / -ray.z / across) * W), y = Math.round((0.5 - (0.5 * ray.y) / -ray.z / tall) * H);
          if (ray.z >= 0 || x < 0 || y < 0 || x >= W || y >= H) missing += 1 / FINE;
          const i = (clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)) * 4;
          sum += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
        }
        light[rows * cols + c] = sum / FINE / 255;
      }
      if (missing < cols * 0.15) rows++;
    }
    if (rows < 11) return false;

    this.compare({ light: light.subarray(0, rows * cols), cols, rows, from: from / degToRad(STEP) });
    const found = findUprights(light, cols, rows, 2, 18).map((u) => ({
      yaw: from + degToRad(u.at * STEP), width: degToRad(Math.max(1, u.width - 1) * STEP), lean: (u.lean * STEP) / DROP,
    }));
    this.remember(found, from, cols * degToRad(STEP), me);
    return true;
  }

  /** Works out from two pictures whether the player is moving forwards or backwards. */
  private compare(now: Glimpse) {
    const turn = (Math.PI * 2) / degToRad(STEP);
    const before = this.last && { ...this.last, from: this.last.from + Math.round((now.from - this.last.from) / turn) * turn };
    if (before && this.sinceLast < 500) this.trend = this.trend * 0.7 + clamp(growth(before, now), -0.08, 0.08);
    else this.trend = 0;
    this.last = now;
    this.sinceLast = 0;
    // Walking forwards is far more likely, so it takes a clear sign to believe otherwise.
    this.backing = this.trend < (this.backing ? -0.01 : -0.02);
  }

  private readMood(data: Uint8ClampedArray, W: number, H: number) {
    const bands = [this.mood.sky, this.mood.haze, this.mood.ground].map((into) => ({ into, r: 0, g: 0, b: 0, n: 0 }));
    for (let y = 0; y < H; y += 3) {
      const band = bands[y < H * 0.38 ? 0 : y < H * 0.58 ? 1 : 2];
      for (let x = 0; x < W; x += 3) {
        const i = (y * W + x) * 4;
        band.r += data[i]; band.g += data[i + 1]; band.b += data[i + 2]; band.n += 255;
      }
    }
    const ease = this.fresh ? 1 : 0.12, seen = new THREE.Color();
    this.fresh = false;
    let light = 0;
    for (const { into, r, g, b, n } of bands) {
      light += (r * 0.3 + g * 0.59 + b * 0.11) / n / 3;
      into.lerp(seen.setRGB(r / n, g / n, b / n, THREE.SRGBColorSpace), ease);
    }
    this.mood.light = lerp(this.mood.light, light, ease);
  }

  /** Compares what it sees now with what it saw before, so one bad glance cannot invent or lose a tree. */
  private remember(found: { yaw: number; width: number; lean: number }[], from: number, span: number, me: Spot) {
    measure(this.covers, me);
    const unseen = new Set(this.covers.filter((c) => Math.abs(around(c.yaw - from - span / 2)) < span / 2 - Math.min(c.width, 0.05)));
    const free = new Set(this.covers);
    for (const f of found) {
      let match: Seen | undefined, nearest = Infinity;
      for (const c of free) {
        const off = Math.abs(around(c.yaw - f.yaw)), fatter = f.width / c.width;
        // A thin far trunk lined up with a thick near one is a different tree.
        if (fatter > 2.2 || fatter < 0.45) continue;
        if (off < nearest && off < Math.max(0.025, c.width * 0.5, 1.5 * Math.sqrt(unsure(c, me)))) { match = c; nearest = off; }
      }
      if (match) {
        free.delete(match);
        unseen.delete(match);
        match.width = lerp(match.width, f.width, 0.25);
        settle(match, f.yaw, me);
        match.dist = clamp(match.dist, THIN / match.width, FAT / match.width);
        match.x = me.x + Math.sin(match.yaw) * match.dist;
        match.z = me.z - Math.cos(match.yaw) * match.dist;
        match.lean = lerp(match.lean, f.lean, 0.25);
        match.sure = Math.min(1, match.sure + 0.3);
      } else {
        const dist = clamp(GIRTH / f.width, 3, 15), sx = Math.sin(f.yaw), sz = -Math.cos(f.yaw);
        // Its direction is well known from the start, but its distance is only a guess.
        const along = (dist * 0.4) ** 2, across = (dist * BLUR) ** 2;
        this.covers.push({
          ...f, yaw: around(f.yaw), dist, x: me.x + sx * dist, z: me.z + sz * dist, sure: 0.2, rest: 0,
          xx: along * sx * sx + across * sz * sz, xz: (along - across) * sx * sz, zz: along * sz * sz + across * sx * sx,
        });
      }
    }
    // One that should be right in front of you is quickest to spot, so it is quickest to doubt.
    for (const c of unseen) c.sure -= c.dist < 5 ? 0.25 : 0.12;
    this.covers = this.covers.filter((c) => c.sure > 0 && c.dist < FAR).sort((a, b) => a.dist - b.dist).slice(0, MOST);
  }

  get trees() { return this.covers.filter((c) => c.sure >= SURE); }
}

/** Which way a tree's spot would have to move to change its direction as seen from here. */
function sideways(c: Seen, me: Spot) {
  const dx = c.x - me.x, dz = c.z - me.z, far = dx * dx + dz * dz || 1;
  return [-dz / far, dx / far];
}

/** How unsure the direction of a tree is from here, as a variance. */
function unsure(c: Seen, me: Spot) {
  const [hx, hz] = sideways(c, me);
  return hx * hx * c.xx + 2 * hx * hz * c.xz + hz * hz * c.zz + BLUR * BLUR;
}

/** Moves a tree by `off` along (hx, hz), by more when its spot is unsure and less when the sighting is (a Kalman filter). */
function nudge(c: Seen, hx: number, hz: number, off: number, doubt: number) {
  const px = c.xx * hx + c.xz * hz, pz = c.xz * hx + c.zz * hz, total = hx * px + hz * pz + doubt;
  c.x += (px / total) * off; c.z += (pz / total) * off;
  c.xx -= (px * px) / total; c.xz -= (px * pz) / total; c.zz -= (pz * pz) / total;
}

/** Corrects a tree from a new sighting. Seeing it from several places pins down its distance, the same way two eyes do. */
function settle(c: Seen, yaw: number, me: Spot) {
  const loose = (c.dist * DRIFT) ** 2;
  c.xx += loose; c.zz += loose;
  const [hx, hz] = sideways(c, me);
  nudge(c, hx, hz, around(yaw - Math.atan2(c.x - me.x, me.z - c.z)), BLUR * BLUR);
  const dist = Math.max(0.3, Math.hypot(c.x - me.x, c.z - me.z)), guess = clamp(GIRTH / c.width, 2, 20);
  // Trunks vary a lot, so width only ever pulls gently.
  nudge(c, (c.x - me.x) / dist, (c.z - me.z) / dist, guess - dist, (guess * 0.9) ** 2);
  c.dist = Math.max(0.3, Math.hypot(c.x - me.x, c.z - me.z));
  c.yaw = Math.atan2(c.x - me.x, me.z - c.z);
}
