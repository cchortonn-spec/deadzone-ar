import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HITBOX, OUTFITS } from "./config";

const loaded = { zombie: null as THREE.Group | null, pistol: null as THREE.Group | null };
let loading: Promise<void> | null = null;

export function loadModels() {
  loading ??= (async () => {
    const loader = new GLTFLoader();
    const [zombie, pistol] = await Promise.all([
      loader.loadAsync("/models/zombie.glb"),
      loader.loadAsync("/models/pistol.glb"),
    ]);
    loaded.zombie = zombie.scene;
    loaded.pistol = pistol.scene;
  })().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

const tinted = new Map<string, THREE.Material>();

function dress(material: THREE.MeshStandardMaterial, outfit: number) {
  const key = `${material.name}-${outfit}`;
  const existing = tinted.get(key);
  if (existing) return existing;
  const copy = material.clone();
  const look = OUTFITS[outfit];
  if (material.name === "Rag") copy.color.set(look.Shirt);
  else if (material.name in look) copy.color.set(look[material.name as keyof typeof look]);
  tinted.set(key, copy);
  return copy;
}

export type ZombieRig = {
  root: THREE.Group;
  hitboxes: THREE.Mesh[];
  parts: Record<"Torso" | "Head" | "ArmL" | "ArmR" | "ForearmL" | "ForearmR" | "LegL" | "LegR" | "ShinL" | "ShinR", THREE.Object3D>;
};

const unseen = new THREE.MeshBasicMaterial();

function addHitbox(parent: THREE.Object3D, part: keyof typeof HITBOX, id: number) {
  const { size: [width, height, depth], at: [x, y, z] } = HITBOX[part];
  const box = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), unseen);
  box.position.set(x, y, z);
  // Raycasts still hit invisible meshes, so this is a target that is never drawn.
  box.visible = false;
  box.userData = { id, part };
  parent.add(box);
  return box;
}

export function createZombie(id: number): ZombieRig {
  const root = new THREE.Group();
  const body = loaded.zombie!.clone(true);
  const outfit = id % OUTFITS.length;
  body.traverse((o) => {
    if (o instanceof THREE.Mesh) o.material = dress(o.material, outfit);
  });
  body.scale.setScalar(0.95 + ((id * 37) % 10) / 90);
  root.add(body);
  const find = (name: string) => body.getObjectByName(name)!;
  const parts = {
    Torso: find("Torso"), Head: find("Head"),
    ArmL: find("ArmL"), ArmR: find("ArmR"), ForearmL: find("ForearmL"), ForearmR: find("ForearmR"),
    LegL: find("LegL"), LegR: find("LegR"), ShinL: find("ShinL"), ShinR: find("ShinR"),
  };
  root.rotation.order = "YXZ";
  const hitboxes = [addHitbox(parts.Head, "head", id), addHitbox(parts.Torso, "torso", id), addHitbox(body, "legs", id)];
  return { root, hitboxes, parts };
}

export type ZombiePose = {
  id: number;
  /** Seconds since it appeared. */
  age: number;
  walking: boolean;
  /** 0 to 1, building up to a strike. */
  windup: number;
  /** 0 to 1, fading after being shot. */
  flinch: number;
  /** 0 to 1, from standing to flat on the ground. */
  fallen: number;
};

export function poseZombie({ parts, root }: ZombieRig, p: ZombiePose) {
  const t = p.age * 3.5 + p.id * 1.7;
  const stride = p.walking ? 1 : 0.12;
  const swing = Math.sin(t) * stride;
  const sway = Math.sin(p.age * 1.3 + p.id);
  const limp = p.fallen;
  const strike = p.windup * p.windup;

  parts.LegL.rotation.x = -0.05 - swing * 0.48 - limp * 0.5;
  parts.ShinL.rotation.x = 0.12 + Math.max(0, Math.cos(t)) * 0.65 * stride + limp * 1.1;
  // The right leg drags, which reads as a limp.
  parts.LegR.rotation.x = 0.08 + swing * 0.3 - limp * 0.2;
  parts.ShinR.rotation.x = 0.2 + Math.max(0, -Math.cos(t)) * 0.25 * stride + limp * 0.5;
  parts.LegR.rotation.z = -0.07;

  parts.Torso.rotation.set(
    0.2 + Math.abs(swing) * 0.05 + strike * 0.16 - p.flinch * 0.55 - limp * 0.25,
    swing * 0.14 + p.flinch * 0.35 * (p.id % 2 ? 1 : -1),
    Math.sin(t) * 0.06 * stride + sway * 0.03,
  );
  parts.Head.rotation.set(-0.18 - p.flinch * 0.5 - limp * 0.3, sway * 0.18, (p.id % 2 ? 0.2 : -0.24) + Math.sin(t * 0.5) * 0.09);

  const reach = (1 - limp) * 1.35;
  parts.ArmL.rotation.set(-reach - strike * 0.75 - sway * 0.08, 0, 0.1 + limp * 0.9);
  parts.ArmR.rotation.set(-reach * 0.82 - strike * 1.0 + sway * 0.1, 0, -0.12 - limp * 1.1);
  parts.ForearmL.rotation.x = -0.22 - strike * 0.25 - p.flinch * 0.5;
  parts.ForearmR.rotation.x = -0.5 + strike * 0.3 - p.flinch * 0.4;

  root.rotation.x = -limp * 1.5;
}

export type PistolRig = { root: THREE.Group; frame: THREE.Object3D; slide: THREE.Object3D; mag: THREE.Object3D };

export function createPistol(): PistolRig {
  const root = new THREE.Group();
  const body = loaded.pistol!.clone(true);
  root.add(body);
  const find = (name: string) => body.getObjectByName(name)!;
  return { root, frame: find("Frame"), slide: find("Slide"), mag: find("Mag") };
}
