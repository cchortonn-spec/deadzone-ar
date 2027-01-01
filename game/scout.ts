import * as THREE from "three";
import { findUprights } from "./trunks";

const { degToRad, clamp, lerp } = THREE.MathUtils;

/** Something tall a zombie can hide behind. Found in the camera picture, or a tree in the drawn woods. */
export type Cover = {
  /** Direction and apparent width, in radians. */
  yaw: number; width: number;
  /** Metres away. */
  dist: number;
  lean: number;
  /** 0 to 1. It counts as real once it has been seen a few times. */
  sure: number;
  /** Milliseconds until another zombie may use it. */
  rest: number;
};

export type Mood = { sky: THREE.Color; ground: THREE.Color; haze: THREE.Color; light: number };

const LOOK_EVERY = 200;
const STEP = 0.5, ROWS = 20, TOP = 15, DROP = 1.55;
const SURE = 0.6;
/** A phone camera sees about this many degrees along its longer side. */
const LENS = 66;
/** Zombies hide side-on, which takes about this many metres. Distance is judged so a trunk always covers that. */
const HIDES = 0.5;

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
  covers: Cover[] = [];
  mood: Mood = { sky: new THREE.Color("#8a938c"), ground: new THREE.Color("#4a4438"), haze: new THREE.Color("#7c857c"), light: 0.45 };
  private canvas = document.createElement("canvas");
  private pen = this.canvas.getContext("2d", { willReadFrequently: true })!;
  private wait = 0;
  private heading = 0;
  private fresh = true;

  /** Returns true when the list of trees may have changed. */
  look(video: HTMLVideoElement, camera: THREE.PerspectiveCamera, heading: number, ms: number) {
    const turned = Math.abs(around(heading - this.heading)) / ms;
    this.heading = heading;
    this.wait -= ms;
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
      const pitch = degToRad(TOP - r * DROP);
      let missing = 0;
      for (let c = 0; c < cols; c++) {
        const yaw = from + degToRad(c * STEP);
        ray.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).applyQuaternion(turn);
        const x = Math.round((0.5 + (0.5 * ray.x) / -ray.z / across) * W), y = Math.round((0.5 - (0.5 * ray.y) / -ray.z / tall) * H);
        if (ray.z >= 0 || x < 0 || y < 0 || x >= W || y >= H) missing++;
        const i = (clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)) * 4;
        light[rows * cols + c] = (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 255;
      }
      if (missing < cols * 0.15) rows++;
    }
    if (rows < 11) return false;

    const found = findUprights(light, cols, rows, 3, 24).map((u) => ({
      yaw: from + degToRad(u.at * STEP), width: degToRad(u.width * STEP), lean: (u.lean * STEP) / DROP,
    }));
    this.remember(found, from, cols * degToRad(STEP));
    return true;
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
  private remember(found: { yaw: number; width: number; lean: number }[], from: number, span: number) {
    const unseen = new Set(this.covers.filter((c) => {
      const into = around(c.yaw - from - span / 2);
      return Math.abs(into) < span / 2 - c.width;
    }));
    for (const f of found) {
      const match = this.covers.find((c) => Math.abs(around(c.yaw - f.yaw)) < Math.max(0.025, c.width * 0.5));
      const dist = clamp(HIDES / f.width, 3, 15);
      if (match) {
        unseen.delete(match);
        match.yaw = around(match.yaw + around(f.yaw - match.yaw) * 0.35);
        match.width = lerp(match.width, f.width, 0.25);
        match.dist = lerp(match.dist, dist, 0.25);
        match.lean = lerp(match.lean, f.lean, 0.25);
        match.sure = Math.min(1, match.sure + 0.22);
      } else if (this.covers.length < 40) this.covers.push({ ...f, yaw: around(f.yaw), dist, sure: 0.2, rest: 0 });
    }
    for (const c of unseen) c.sure -= 0.1;
    this.covers = this.covers.filter((c) => c.sure > 0);
  }

  get trees() { return this.covers.filter((c) => c.sure >= SURE); }
}
