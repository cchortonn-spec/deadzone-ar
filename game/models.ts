import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export const loaded = {
  zombie: null as THREE.Group | null, pistol: null as THREE.Group | null,
  bark: null as THREE.Texture | null, bumps: null as THREE.Texture | null, leaves: null as THREE.Texture | null,
};
let loading: Promise<void> | null = null;

export function loadModels() {
  loading ??= (async () => {
    const loader = new GLTFLoader(), pictures = new THREE.TextureLoader();
    const [zombie, pistol, bark, bumps, leaves] = await Promise.all([
      loader.loadAsync("/models/zombie.glb"),
      loader.loadAsync("/models/pistol.glb"),
      pictures.loadAsync("/textures/bark.webp"),
      pictures.loadAsync("/textures/bark-bumps.webp"),
      pictures.loadAsync("/textures/leaves.webp"),
    ]);
    loaded.zombie = zombie.scene;
    loaded.pistol = pistol.scene;
    for (const t of [bark, bumps]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    for (const t of [bark, leaves]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; }
    Object.assign(loaded, { bark, bumps, leaves });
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
