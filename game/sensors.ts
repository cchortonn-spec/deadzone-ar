import * as THREE from "three";

export const look = { yaw: 0, pitch: 0, orientation: null as DeviceOrientationEvent | null };

/** iOS only grants motion access from a tap, so call this before any other await. */
export async function requestMotion() {
  const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
  if (D?.requestPermission) return (await D.requestPermission()) === "granted";
  return !!D;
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
