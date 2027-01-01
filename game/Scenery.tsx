import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FLOOR } from "./config";
import { loaded } from "./models";
import { type Cover, type Mood, MOST } from "./scout";

/** Reads a colour or number from app/globals.css so the 3D scene and the page always match. */
export const cssValue = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** The same "random" numbers every time, so the woods do not change between games. */
function dice(seed: number) {
  return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}

/** Works out where the trees stand. The nearest are close enough to hide a zombie, the rest fill the distance. */
function plantTrees() {
  const roll = dice(41), trees: { x: number; z: number; radius: number; turn: number; kind: number }[] = [];
  for (let tries = 0; trees.length < 90 && tries < 4000; tries++) {
    const a = roll() * Math.PI * 2, d = trees.length < 16 ? 5.5 + roll() * 6.5 : 9 + roll() * 20;
    const x = Math.sin(a) * d, z = -Math.cos(a) * d;
    // Keeps a gap straight ahead, for the first zombie and the title screen.
    if (Math.abs(a - Math.PI * 2) < 0.16 || a < 0.16 || trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.9)) continue;
    trees.push({ x, z, radius: 0.24 + roll() * 0.16, turn: roll() * 6.3, kind: trees.length % 3 });
  }
  return trees;
}
const TREES = plantTrees();
export const drawnCovers = (): Cover[] => TREES.filter((t) => Math.hypot(t.x, t.z) < 12.5).map((t) => {
  const dist = Math.hypot(t.x, t.z);
  return { x: t.x, z: t.z, yaw: Math.atan2(t.x, -t.z), width: (t.radius * 2.1) / dist, dist, lean: 0, sure: 1, rest: 0 };
});

/** A trunk one metre across at chest height, with flared roots, a slight bend and bare branches. */
function trunkShape(seed: number) {
  const roll = dice(seed * 977 + 5), tall = 11, bend = roll() * 0.9 - 0.45;
  const limb = (length: number, thick: number, thin: number, sides: number, rings: number) => {
    const g = new THREE.CylinderGeometry(thin, thick, length, sides, rings);
    g.translate(0, length / 2, 0);
    return g;
  };
  const trunk = limb(tall, 0.5, 0.26, 11, 12), at = trunk.attributes.position;
  for (let i = 0; i < at.count; i++) {
    const y = at.getY(i), around = Math.atan2(at.getZ(i), at.getX(i));
    const roots = Math.exp(-y * 2.4) * (0.75 + 0.45 * Math.sin(around * 4 + seed));
    const lumps = 1 + roots + 0.06 * Math.sin(around * 3 + y * 1.7 + seed) + 0.04 * Math.sin(around * 5 - y * 2.3);
    at.setX(i, at.getX(i) * lumps + bend * Math.sin(y * 0.35));
    at.setZ(i, at.getZ(i) * lumps);
  }
  const uv = trunk.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 7);
  const parts: THREE.BufferGeometry[] = [trunk];
  for (let i = 0; i < 9; i++) {
    const y = 2.3 + roll() * 6.5, length = 1.6 + roll() * 2.6;
    const branch = limb(length, 0.1, 0.02, 5, 3);
    const points = branch.attributes.position;
    for (let k = 0; k < points.count; k++) points.setX(k, points.getX(k) + Math.sin(points.getY(k) * 1.6 + i) * 0.14);
    branch.rotateZ(0.75 + roll() * 0.7).rotateY(roll() * 6.3).translate(bend * Math.sin(y * 0.35), y, 0);
    parts.push(branch);
  }
  const shape = mergeGeometries(parts);
  shape.computeVertexNormals();
  return shape;
}

/** The night woods drawn when the camera is off. */
export function Woods({ onReady }: { onReady?: (trunks: THREE.Object3D[]) => void }) {
  const camera = useThree((s) => s.camera);
  const torch = useRef<THREE.SpotLight>(null);
  const { trunks, ground, dispose } = useMemo(() => {
    const bark = new THREE.MeshStandardMaterial({ map: loaded.bark, normalMap: loaded.bumps, roughness: 1, color: cssValue("--night-bark") });
    const place = new THREE.Object3D();
    const trunks = [0, 1, 2].map((kind) => {
      const mine = TREES.filter((t) => t.kind === kind);
      const mesh = new THREE.InstancedMesh(trunkShape(kind + 1), bark, mine.length);
      mine.forEach((t, i) => {
        place.position.set(t.x, FLOOR - 0.06, t.z);
        place.rotation.y = t.turn;
        place.scale.set(t.radius * 2, 1, t.radius * 2);
        place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      });
      mesh.computeBoundingSphere();
      return mesh;
    });
    const leaves = loaded.leaves!.clone();
    leaves.wrapS = leaves.wrapT = THREE.RepeatWrapping;
    leaves.repeat.set(28, 28);
    const ground = new THREE.MeshStandardMaterial({ map: leaves, color: cssValue("--night-ground"), roughness: 1 });
    return { trunks, ground, dispose: () => { for (const t of trunks) { t.geometry.dispose(); t.dispose(); } bark.dispose(); ground.dispose(); leaves.dispose(); } };
  }, []);
  useEffect(() => { onReady?.(trunks); return dispose; }, [trunks, onReady, dispose]);
  const aim = useMemo(() => new THREE.Object3D(), []);
  useFrame(() => {
    const light = torch.current!;
    light.position.copy(camera.position);
    aim.position.set(0.02, -0.03, -1).applyQuaternion(camera.quaternion);
  });
  return (
    <>
      {trunks.map((t, i) => <primitive key={i} object={t} />)}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR, 0]}><planeGeometry args={[80, 80]} /><primitive object={ground} attach="material" /></mesh>
      <primitive object={aim} />
      <spotLight ref={torch} target={aim} intensity={13} angle={0.6} penumbra={0.85} decay={0.6} distance={32} color="#ffeecf" />
    </>
  );
}

/** Lighting. With the camera on it copies the brightness and colours of the real surroundings. */
export function Surroundings({ night, mood }: { night: boolean; mood?: Mood }) {
  const colour = useMemo(() => cssValue("--night"), []);
  const dim = useMemo(() => Number(cssValue("--camera-brightness")) || 1, []);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const sky = useRef<THREE.HemisphereLight>(null), sun = useRef<THREE.DirectionalLight>(null), ground = useRef<THREE.Mesh>(null);
  useFrame(() => {
    ground.current?.position.set(camera.position.x, FLOOR, camera.position.z);
    if (night || !mood || !sky.current || !sun.current) return;
    const even = (c: THREE.Color, into: THREE.Color) => into.copy(c).multiplyScalar(0.75 / Math.max(0.03, c.r, c.g, c.b)).lerp(WHITE, 0.35);
    const power = THREE.MathUtils.clamp(0.25 + mood.light * 1.7, 0.48, 1.4) * dim;
    even(mood.sky, sky.current.color);
    even(mood.ground, sky.current.groundColor).multiplyScalar(0.45);
    sky.current.intensity = 2.6 * power;
    even(mood.sky, sun.current.color);
    sun.current.intensity = 1.7 * power;
    (scene.fog as THREE.Fog | null)?.color.copy(mood.haze).multiplyScalar(dim * dim);
  });
  return (
    <>
      <hemisphereLight ref={sky} args={["#9fb4c4", "#1c1a16", night ? 1.1 : 2.2]} />
      <directionalLight ref={sun} position={[1.5, 4, 2]} intensity={night ? 0.55 : 1.8} color={night ? "#a9c4dd" : "#ffffff"} />
      {night
        ? <><color attach="background" args={[colour]} /><fog attach="fog" args={[colour, 4, 25]} /></>
        : <fog attach="fog" args={["#7c857c", 6, 42]} />}
      {/* With a camera picture this floor is invisible, but still hides zombies that are below ground.
          It is a plane, not a disc: a vertex directly under the player breaks the perspective maths. */}
      {!night && (
        <mesh ref={ground} rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR, 0]} renderOrder={-1}>
          <planeGeometry args={[80, 80]} /><meshBasicMaterial colorWrite={false} />
        </mesh>
      )}
    </>
  );
}
const WHITE = new THREE.Color("#ffffff");

/** Invisible shapes standing where the real trees are, so zombies pass behind them. */
export class Hideouts {
  readonly mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }), MOST);
  private place = new THREE.Object3D();

  constructor() {
    this.mesh.count = 0;
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
  }

  update(trees: Cover[]) {
    this.mesh.count = trees.length;
    this.place.rotation.order = "YXZ";
    trees.forEach((t, i) => {
      this.place.position.set(t.x, 0, t.z);
      this.place.rotation.set(0, -t.yaw, Math.atan(t.lean));
      this.place.scale.set(t.width * t.dist, 12, 1);
      this.place.updateMatrix();
      this.mesh.setMatrixAt(i, this.place.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.computeBoundingSphere();
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
