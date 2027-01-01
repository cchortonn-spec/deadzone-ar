import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export const loaded = { zombie: null as THREE.Group | null, pistol: null as THREE.Group | null };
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

export type PistolRig = { root: THREE.Group; frame: THREE.Object3D; slide: THREE.Object3D; mag: THREE.Object3D };

export function createPistol(): PistolRig {
  const root = new THREE.Group();
  const body = loaded.pistol!.clone(true);
  root.add(body);
  const find = (name: string) => body.getObjectByName(name)!;
  return { root, frame: find("Frame"), slide: find("Slide"), mag: find("Mag") };
}
