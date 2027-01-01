import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { HITBOX, OUTFITS } from "./config";
import { loaded } from "./models";

const { lerp, clamp } = THREE.MathUtils;
const TURN = Math.PI * 2;
const ease = (t: number) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
/** Goes 0 to 1 as t passes from a to b. */
const during = (t: number, a: number, b: number) => ease((t - a) / (b - a));
const bump = (t: number) => Math.sin(clamp(t, 0, 1) * Math.PI);

const SIDES = ["L", "R"] as const;
const BONES = [
  "Hips", "Spine", "Chest", "Neck", "Head", "Jaw", "ArmL", "ArmR", "ForearmL", "ForearmR", "HandL", "HandR",
  "LegL", "LegR", "ShinL", "ShinR", "FootL", "FootR",
] as const;
type BoneName = (typeof BONES)[number];

/** What makes each zombie move differently from the next. */
export type Traits = {
  runner: boolean;
  /** 0 is an even walk, 1 drags a leg badly. */
  limp: number;
  limpSide: 1 | -1;
  slump: number;
  headTilt: number;
  /** How far each arm is raised when nobody is near, 0 to 1. */
  armL: number;
  armR: number;
  /** Voice pitch. */
  voice: number;
  /** Random offset so no two move in time with each other. */
  offset: number;
};

export type ZombieRig = {
  root: THREE.Group;
  hitboxes: THREE.Object3D[];
  bones: Record<BoneName, THREE.Bone>;
  traits: Traits;
  width: number;
  /** The pose at the moment of death, so the fall starts from it. */
  last: { hips: THREE.Vector3; turns: THREE.Quaternion[] } | null;
  dispose: () => void;
};

const tinted = new Map<string, THREE.Material>();

function dress(material: THREE.MeshStandardMaterial, outfit: number) {
  const key = `${material.name}-${outfit}`;
  const existing = tinted.get(key);
  if (existing) return existing;
  const copy = material.clone();
  const look = OUTFITS[outfit];
  if (material.name in look) copy.color.set(look[material.name as keyof typeof look]);
  if (material.name === "Wet") {
    // Clouded eyes catch a little light, so they still show in dark rooms.
    copy.emissiveMap = copy.map;
    copy.emissive.set("#8f8f80");
  }
  tinted.set(key, copy);
  return copy;
}

/** A repeatable random number from 0 to 1 for zombie `id`. */
const chance = (id: number, n: number) => { const v = Math.sin(id * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); };

const unseen = new THREE.MeshBasicMaterial();

export function createZombie(id: number, runner = false): ZombieRig {
  const root = new THREE.Group();
  const body = SkeletonUtils.clone(loaded.zombie!) as THREE.Group;
  const outfit = id % OUTFITS.length;
  const skeletons = new Set<THREE.Skeleton>();
  body.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    o.material = dress(o.material as THREE.MeshStandardMaterial, outfit);
    // A fixed, roomy size, because the automatic one ignores arms that reach out and bodies that fall over.
    o.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 1.9);
    skeletons.add(o.skeleton);
  });
  const hair = body.getObjectByName("Hair");
  if (hair) hair.visible = chance(id, 1) > 0.3;
  const width = lerp(0.94, 1.12, chance(id, 2));
  const height = lerp(0.95, 1.05, chance(id, 3));
  body.scale.set(width, height, width);
  root.add(body);

  const bones = Object.fromEntries(BONES.map((n) => [n, body.getObjectByName(n)])) as Record<BoneName, THREE.Bone>;
  for (const name of BONES) bones[name].userData.rest = bones[name].position.clone();
  const hitboxes = (["Head", "Chest", "Hips"] as const).map((bone) => {
    const { part, size: [w, h, d], at: [x, y, z] } = HITBOX[bone];
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), unseen);
    box.position.set(x, y, z);
    // Raycasts still hit invisible meshes, so this is a target that is never drawn.
    box.visible = false;
    box.userData = { id, part };
    bones[bone].add(box);
    return box;
  });
  const traits: Traits = {
    runner,
    limp: runner ? chance(id, 4) * 0.25 : 0.25 + chance(id, 4) * 0.75,
    limpSide: chance(id, 5) > 0.5 ? 1 : -1,
    slump: chance(id, 6),
    headTilt: (chance(id, 7) - 0.5) * 0.75,
    // Some runners pump their arms, others already have them stretched out towards you.
    armL: runner ? (chance(id, 8) > 0.6 ? 0.75 : 0.05) : chance(id, 8) ** 1.5,
    armR: runner ? (chance(id, 9) > 0.6 ? 0.85 : 0.05) : chance(id, 9) ** 1.5,
    voice: lerp(0.84, 1.14, chance(id, 10)) * (runner ? 1.06 : 1),
    offset: chance(id, 11) * 50,
  };
  const dispose = () => {
    for (const box of hitboxes) box.geometry.dispose();
    for (const s of skeletons) s.dispose();
  };
  return { root, hitboxes, bones, traits, width, last: null, dispose };
}

/** Metres covered by one full cycle of both legs. Matching this to ground speed is what stops feet sliding. */
export const strideLength = (pace: number, runner: boolean) => (runner ? 0.55 + pace * 0.45 : 0.6 + pace * 0.38);

export type ZombiePose = {
  /** Seconds since it appeared. */
  age: number;
  /** Counts up by 1 for every full cycle of both legs. */
  phase: number;
  /** Current speed in metres a second. */
  pace: number;
  /** 0 to 1, how much it is reaching for you. */
  reach: number;
  /** 0 to 1, blended in when it is close enough to attack. */
  attacking: number;
  /** 0 to 1 through each attack, landing at 1. */
  strike: number;
  /** Which arm leads this attack. */
  lead: 1 | -1;
  /** 0 to 1, fading after being shot, and which side the bullet hit. */
  flinch: number;
  flinchSide: number;
  /** 0 to 1, mouth opening with the voice. */
  jaw: number;
  /** 0 to 1, climbing out of the ground. */
  rise: number;
};

const RAISED = Math.PI / 4;
const unraise = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), RAISED);
const raise = unraise.clone().invert();
const euler = new THREE.Euler();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const THIGH = 0.42, SHIN = 0.41, ANKLE = 0.09;

const turn = (bone: THREE.Bone, x: number, y = 0, z = 0) => bone.quaternion.setFromEuler(euler.set(x, y, z, "YXZ"));

/** Angles are measured from an arm hanging straight down. Negative `forward` lifts it to the front. */
function setArm(bones: ZombieRig["bones"], side: "L" | "R", forward: number, out: number, twist: number, elbow: number, wrist: number) {
  const s = side === "L" ? 1 : -1;
  bones[`Arm${side}`].quaternion.setFromEuler(euler.set(forward, twist * s, out * s, "XZY")).multiply(unraise);
  bones[`Forearm${side}`].quaternion.setFromEuler(euler.set(elbow, 0, 0));
  bones[`Hand${side}`].quaternion.copy(raise).multiply(q1.setFromEuler(euler.set(wrist, 0, 0.1 * s))).multiply(unraise);
}

/** Bends the hip and knee so the foot lands exactly on a spot on the ground. */
function plantFoot(bones: ZombieRig["bones"], side: "L" | "R", x: number, y: number, z: number, pitch: number, splay: number) {
  const hips = bones.Hips, leg = bones[`Leg${side}`];
  const s = side === "L" ? 1 : -1;
  v1.copy(leg.userData.rest).applyQuaternion(hips.quaternion).add(hips.position);
  v2.set(x, y, z).sub(v1);
  const length = clamp(v2.length(), 0.25, THIGH + SHIN - 0.004);
  const hip = Math.acos(clamp((THIGH ** 2 + length ** 2 - SHIN ** 2) / (2 * THIGH * length), -1, 1));
  const knee = Math.PI - Math.acos(clamp((THIGH ** 2 + SHIN ** 2 - length ** 2) / (2 * THIGH * SHIN), -1, 1));
  q1.setFromUnitVectors(DOWN, v2.normalize()).multiply(q2.setFromEuler(euler.set(-hip, splay * s * 0.7, 0, "YXZ")));
  leg.quaternion.copy(q3.copy(hips.quaternion).invert()).multiply(q1);
  bones[`Shin${side}`].quaternion.setFromEuler(euler.set(knee, 0, 0));
  q1.multiply(bones[`Shin${side}`].quaternion);
  bones[`Foot${side}`].quaternion.copy(q1.invert()).multiply(q2.setFromEuler(euler.set(pitch, splay * s, 0, "YXZ")));
}

/** Each foot is on the ground for this share of a cycle. */
const stance = (runner: boolean, pace: number) => (runner ? lerp(0.44, 0.3, clamp((pace - 1) / 3, 0, 1)) : 0.64);

/** Counts footfalls, so the game can play a step sound when it changes. */
export const footfalls = (phase: number) => Math.floor(phase * 2);

export function poseZombie(rig: ZombieRig, p: ZombiePose) {
  const { bones, traits } = rig;
  const run = traits.runner ? 1 : 0;
  /** 0 is a jog, 1 is a flat-out sprint. */
  const sprint = run * clamp((p.pace - 1.2) / 2, 0, 1);
  const t = p.age + traits.offset;
  const moving = clamp(p.pace / 0.22, 0, 1);
  const on = stance(traits.runner, p.pace);
  const travel = (strideLength(p.pace, traits.runner) * on * moving) / rig.width;
  const cycle = Math.cos(p.phase * TURN);
  const weight = Math.cos((p.phase - on / 2) * TURN);
  const limp = traits.limp * moving;
  const onBadLeg = Math.max(0, weight * traits.limpSide);
  const sway = Math.sin(t * 0.83) * 0.6 + Math.sin(t * 1.37 + 2) * 0.4;
  const breath = Math.sin(t * (run ? 3.4 : 1.6));
  const twitchAt = (t * 0.37) % 1;
  const twitch = Math.floor(t * 0.37) % 3 === 0 ? bump(twitchAt / 0.09) : 0;
  const hit = p.flinch * p.flinch;
  const { attacking: a, strike } = p;
  const wind = a * during(strike, 0.2, 0.72) * (1 - during(strike, 0.84, 1));
  const slam = a * Math.max(during(strike, 0.84, 1), 1 - during(strike, 0, 0.28));
  const climb = 1 - p.rise;
  const crouch = bump(p.rise * 1.1 - 0.1) * (p.rise < 1 ? 1 : 0);

  const { Hips, Spine, Chest, Neck, Head, Jaw } = bones;
  Hips.position.set(
    weight * lerp(0.03, 0.018, run) * moving + sway * 0.012 + traits.limpSide * onBadLeg * limp * 0.03,
    0.9 - lerp(0.03, 0.055, run) - traits.slump * 0.025
      + Math.cos(p.phase * TURN * 2) * lerp(-0.016, 0.03 + sprint * 0.022, run) * moving
      - onBadLeg * limp * 0.035 - crouch * 0.3 - slam * 0.05 - hit * 0.04,
    slam * 0.12 - wind * 0.05 - hit * 0.07 + run * moving * 0.03,
  );
  turn(Hips, 0.05 + run * moving * 0.13 + sprint * 0.14 + crouch * 0.35 + slam * 0.12, -cycle * lerp(0.1, 0.16, run) * moving, weight * 0.05 * moving - traits.limpSide * onBadLeg * limp * 0.06);

  const hunch = 0.12 + traits.slump * 0.14 + run * moving * 0.1 + sprint * 0.07;
  turn(Spine, hunch + breath * 0.012 + crouch * 0.3 + slam * 0.16 - wind * 0.1 - hit * 0.22, cycle * 0.07 * moving + p.flinchSide * hit * 0.25, -weight * 0.05 * moving + sway * 0.025);
  turn(
    Chest,
    hunch * 0.9 + breath * 0.02 + crouch * 0.2 + slam * 0.2 - wind * 0.16 - hit * 0.3,
    cycle * lerp(0.13, 0.24, run) * moving + p.lead * (slam * 0.34 - wind * 0.38) + p.flinchSide * hit * 0.5,
    -weight * 0.04 * moving + sway * 0.03 + traits.limpSide * limp * 0.05,
  );

  // The head hangs loose: it follows each step slightly late, and lolls to its favourite side.
  const late = Math.cos((p.phase - 0.11) * TURN * 2), lateSide = Math.cos((p.phase - on / 2 - 0.1) * TURN);
  const level = -(hunch * 1.7 + 0.05 + run * moving * 0.1 + sprint * 0.2 + crouch * 0.6);
  turn(Neck, 0.1 + level * 0.45 + late * 0.03 * moving - hit * 0.2, sway * 0.08, lateSide * 0.05 * moving + traits.headTilt * 0.35);
  turn(
    Head,
    level * 0.5 + late * lerp(0.05, 0.035, run) * moving - p.jaw * 0.14 - slam * 0.1 + wind * 0.12 - hit * 0.45 + twitch * 0.12,
    Math.sin(t * 0.55) * 0.12 - cycle * 0.06 * moving + twitch * 0.35 * (traits.limpSide as number) + p.flinchSide * hit * 0.3,
    traits.headTilt * 0.6 + lateSide * 0.07 * moving + twitch * 0.16,
  );
  turn(Jaw, clamp(0.03 + p.jaw * 0.42 + (slam + wind) * 0.2 + breath * 0.02, 0, 0.5));

  for (const side of SIDES) {
    const s = side === "L" ? 1 : -1;
    const base = side === "L" ? traits.armL : traits.armR;
    const up = Math.max(base, p.reach * lerp(0.75, 1, base));
    const drift = Math.sin(t * 1.1 + s * 1.9) * 0.07 + Math.sin(t * 2.3 + s) * 0.03;
    const swing = cycle * s * moving * lerp(0.2, 0.55 + sprint * 0.3, run) * (1 - up * 0.7);
    let forward = lerp(-0.05, -1.42, up) + swing + drift - run * moving * 0.25 * (1 - up);
    let elbow = lerp(-0.22, -0.28, up) - run * moving * (1 - up) * 1.05 + Math.min(0, swing) * 0.5 - drift;
    let out = lerp(0.09, -0.02, up) + Math.abs(drift) * 0.4;
    let wrist = lerp(0.1, 0.5, up) + drift * 2;

    const leads = s === p.lead ? 1 : 0.45;
    forward = lerp(forward, -1.45 - wind * 0.95 * leads + slam * 0.55 * leads, a);
    elbow = lerp(elbow, -0.35 - wind * 0.75 * leads + slam * 0.15, a);
    out = lerp(out, 0.05 + wind * 0.25 - slam * 0.22 * leads, a);
    wrist = lerp(wrist, 0.15 - wind * 0.45 + slam * 0.5, a);

    // Climbing out: reach overhead, then push down on the ground.
    const pull = climb > 0 ? 1 - during(p.rise, 0.72, 1) : 0;
    const press = during(p.rise, 0.12, 0.5);
    forward = lerp(forward, lerp(-2.75 + s * 0.2, -0.75, press), pull);
    elbow = lerp(elbow, lerp(-0.25, -0.65, press), pull);
    out = lerp(out, lerp(0.1, 0.35, press), pull);
    wrist = lerp(wrist, lerp(0.4, -0.7, press), pull);

    const shot = hit * (s * p.flinchSide > 0 ? 1 : 0.5);
    setArm(bones, side, forward + shot * 0.55, out + shot * 0.45, 0, elbow - shot * 0.5, wrist);

    const bad = s === traits.limpSide ? limp : 0;
    const along = (((p.phase + (s > 0 ? 0 : 0.5 + traits.limp * 0.05)) % 1) + 1) % 1;
    const splay = 0.1 + bad * 0.5;
    let z: number, lift = 0, pitch = 0;
    if (along < on) {
      const u = along / on;
      z = travel * (0.5 - u);
      const heel = during(u, 0.66, 1);
      pitch = (heel * lerp(0.5, 0.75, run) - (1 - during(u, 0, 0.16)) * 0.2 * (1 - run)) * moving * (1 - bad * 0.6);
    } else {
      const u = (along - on) / (1 - on);
      z = travel * (ease(u) - 0.5);
      lift = bump(u ** lerp(1, 0.75, sprint)) * lerp(0.06, 0.15 + sprint * 0.24, run) * moving * (1 - bad * 0.85);
      pitch = (lerp(lerp(0.5, 0.75 + sprint * 0.5, run), -0.2 * (1 - run), ease(u)) * (1 - bad * 0.5) + bad * 0.35 * bump(u)) * moving;
    }
    z -= bad * 0.06;
    const heelUp = Math.max(0, Math.sin(pitch)) * 0.13;
    const brace = a * (s === p.lead ? -0.1 : 0.14) + hit * (s === p.flinchSide ? -0.16 : 0.05);
    plantFoot(bones, side, s * (0.1 + 0.02 * traits.slump - run * moving * 0.035), ANKLE + lift + heelUp, z + brace, pitch, splay);
  }
}

export type Fall = "back" | "front" | "twist";
/** Milliseconds from the fatal shot until the body lands. */
export const LANDS = { back: 640, front: 760, twist: 820 };

/** Plays a fall, starting from whatever pose the zombie died in. `ms` counts from the fatal shot. */
export function poseFall(rig: ZombieRig, fall: Fall, ms: number) {
  const { bones, traits } = rig;
  rig.last ??= { hips: bones.Hips.position.clone(), turns: BONES.map((n) => bones[n].quaternion.clone()) };
  const s = traits.limpSide;
  const land = LANDS[fall];
  const settle = ms > land ? Math.exp(-(ms - land) / 110) * Math.sin(((ms - land) / 90) * Math.PI) : 0;
  const { Hips, Spine, Chest, Neck, Head, Jaw } = bones;
  const near = s > 0 ? "L" : "R", far = s > 0 ? "R" : "L";

  if (fall === "back") {
    const drop = clamp((ms - 60) / (land - 60), 0, 1) ** 1.9;
    const snap = bump(ms / 420), fold = bump(drop);
    const tip = drop * 1.52;
    const leg = 0.87 - fold * 0.2;
    Hips.position.set(0, Math.cos(tip) * leg + drop * 0.1 + Math.abs(settle) * 0.025, -Math.sin(tip) * leg);
    turn(Hips, -tip, s * drop * 0.12);
    turn(Spine, fold * 0.25 - snap * 0.25, 0, s * drop * 0.06);
    turn(Chest, fold * 0.3 - snap * 0.3 - settle * 0.06, s * snap * 0.3);
    turn(Neck, -snap * 0.35 + fold * 0.2);
    turn(Head, -snap * 0.5 + fold * 0.3 - settle * 0.2, s * drop * 0.65, s * drop * 0.15);
    setArm(bones, near, lerp(-0.9, -0.1, drop) - fold * 0.9, 0.25 + drop * 0.95, 0, -0.5 - drop * 0.35, 0.2);
    setArm(bones, far, lerp(-0.6, -0.25, drop) - fold * 0.7, 0.2 + drop * 0.45, 0, -0.4 - drop * 0.1, 0.2);
    turn(bones[`Leg${near}`], -fold * 0.75 - drop * 0.42, 0, s * drop * 0.22);
    turn(bones[`Shin${near}`], fold * 1.1 + drop * 0.85);
    turn(bones[`Leg${far}`], -fold * 0.55 - drop * 0.06, 0, -s * drop * 0.12);
    turn(bones[`Shin${far}`], fold * 0.9 + drop * 0.1);
    for (const side of SIDES) turn(bones[`Foot${side}`], 0.35 * drop, 0, (side === "L" ? -1 : 1) * drop * 0.4);
  } else {
    const spin = fall === "twist" ? s : 0;
    const kneel = during(ms, 0, land * 0.52);
    const drop = clamp((ms - land * 0.42) / (land * 0.58), 0, 1) ** 1.8;
    const tip = kneel * 0.12 + drop * 1.42;
    Hips.position.set(spin * drop * 0.16, lerp(lerp(0.86, 0.47, kneel), 0.115, drop) + Math.abs(settle) * 0.02, kneel * 0.04 + drop * 0.34);
    turn(Hips, tip, spin * (kneel * 0.35 + drop * 0.5), spin * drop * 0.16);
    turn(Spine, kneel * 0.3 - drop * 0.3, spin * kneel * 0.25, 0);
    turn(Chest, kneel * 0.35 - drop * 0.32 + settle * 0.06, spin * kneel * 0.3);
    turn(Neck, kneel * 0.35 - drop * 0.4, 0);
    turn(Head, kneel * 0.3 - drop * 0.35, s * drop * 0.95, s * drop * 0.1);
    setArm(bones, near, lerp(-0.25, -2.5, drop), 0.15 + drop * 0.45, 0, -0.25 - drop * 0.55, 0.3);
    setArm(bones, far, lerp(-0.15, 0.12, drop), 0.15 + drop * 0.25, 0, -0.2 - drop * 0.1, 0.2);
    const buckle = bump(kneel) * 0.45;
    turn(bones[`Leg${near}`], -buckle - kneel * 0.14 - drop * 0.42, 0, s * drop * 0.35);
    turn(bones[`Shin${near}`], lerp(0.2, 1.52, kneel) - drop * 0.62);
    turn(bones[`Leg${far}`], -buckle - kneel * 0.1 + drop * 0.18, 0, -s * drop * 0.06);
    turn(bones[`Shin${far}`], lerp(0.2, 1.52, kneel) - drop * 1.4);
    for (const side of SIDES) turn(bones[`Foot${side}`], kneel * 0.9, 0, 0);
  }
  turn(Jaw, 0.22);

  const blend = ease(ms / 190);
  if (blend < 1) {
    Hips.position.lerp(rig.last.hips, 1 - blend);
    BONES.forEach((n, i) => bones[n].quaternion.slerp(rig.last!.turns[i], 1 - blend));
  }
}
