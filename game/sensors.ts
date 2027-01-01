import * as THREE from "three";
import { Steps } from "./steps";

export const look = { yaw: 0, pitch: 0, orientation: null as DeviceOrientationEvent | null };

/** Where the player has walked to, in metres from where they started. */
export const walk = {
  x: 0, z: 0,
  /** Metres stepped in real life that the game has not moved through yet. */
  owed: 0,
  /** Total distance, and speed right now in metres a second. */
  metres: 0, pace: 0,
};
let steps = new Steps();

export function resetWalk() {
  Object.assign(walk, { x: 0, z: 0, owed: 0, metres: 0, pace: 0 });
  steps = new Steps();
}

export function feelStep(e: DeviceMotionEvent) {
  const a = e.accelerationIncludingGravity, turn = e.rotationRate;
  if (!a || a.x === null || a.y === null || a.z === null) return;
  walk.owed += steps.feel([a.x, a.y, a.z], Math.hypot(turn?.alpha ?? 0, turn?.beta ?? 0, turn?.gamma ?? 0), e.interval || 16);
}

/** Moves the player through the steps they have taken, spread out so the view glides instead of jumping. */
export function applyWalk(camera: THREE.Camera, heading: number, backwards: boolean, ms: number) {
  const moved = walk.owed * (1 - Math.exp(-ms / 260));
  walk.owed -= moved;
  walk.metres += moved;
  walk.pace += (moved / (ms / 1000) - walk.pace) * Math.min(1, ms / 250);
  const way = backwards ? -moved : moved;
  walk.x += Math.sin(heading) * way;
  walk.z -= Math.cos(heading) * way;
  camera.position.set(walk.x, 0, walk.z);
}

/** iOS only grants motion access from a tap, so call this before any other await. */
export async function requestMotion() {
  type Asks = { requestPermission?: () => Promise<string> } | undefined;
  const turning = window.DeviceOrientationEvent as unknown as Asks, moving = window.DeviceMotionEvent as unknown as Asks;
  const answers = await Promise.all([turning, moving].map((D) => D?.requestPermission?.()));
  return !!turning && answers.every((a) => a === undefined || a === "granted");
}

const euler = new THREE.Euler();
const screenQ = new THREE.Quaternion();
const back = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const Z = new THREE.Vector3(0, 0, 1);
const rad = THREE.MathUtils.degToRad;

export function applyLook(camera: THREE.Camera) {
  const o = look.orientation;
  if (o && o.alpha !== null) {
    euler.set(rad(o.beta ?? 0), rad(o.alpha), -rad(o.gamma ?? 0), "YXZ");
    camera.quaternion.setFromEuler(euler).multiply(back)
      .multiply(screenQ.setFromAxisAngle(Z, -rad(screen.orientation?.angle ?? 0)));
  } else {
    camera.quaternion.setFromEuler(euler.set(look.pitch, look.yaw, 0, "YXZ"));
  }
}
