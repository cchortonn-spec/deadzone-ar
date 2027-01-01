import { useFrame, useThree } from "@react-three/fiber";
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { SPAWN, ZOMBIE, PISTOL, SCORE } from "./config";
import { applyLook } from "./sensors";

export type Shot = { hit: boolean; points: number; killed: boolean };
export type WorldHandle = { shoot: () => Shot };
type Enemy = { id: number; x: number; z: number; health: number; cooldown: number; dying: number; flash: number };
type Props = { onDamage: (n: number) => void; onThreat: (side: string) => void };

function Box({ at, size, color, part }: { at: [number, number, number]; size: [number, number, number]; color: string; part?: string }) {
  return <mesh position={at} userData={{ part }}><boxGeometry args={size} /><meshStandardMaterial color={color} /></mesh>;
}

export const World = forwardRef<WorldHandle, Props>(function World({ onDamage, onThreat }, ref) {
  const camera = useThree((s) => s.camera);
  const [ids, setIds] = useState<number[]>([]);
  const enemies = useRef(new Map<number, Enemy>());
  const groups = useRef(new Map<number, THREE.Group>());
  const timer = useRef({ next: 800, count: 0 });
  const ray = useRef(new THREE.Raycaster());

  useImperativeHandle(ref, () => ({
    shoot() {
      ray.current.setFromCamera(new THREE.Vector2(0, 0), camera);
      const first = ray.current.intersectObjects([...groups.current.values()], true)[0];
      let o: THREE.Object3D | null = first?.object ?? null;
      while (o && o.userData.id === undefined) o = o.parent;
      const e = o ? enemies.current.get(o.userData.id) : undefined;
      if (!e || e.dying) return { hit: false, points: 0, killed: false };
      const head = first.object.userData.part === "head";
      e.health -= PISTOL.damage * (head ? PISTOL.headMultiplier : 1);
      e.flash = 120;
      const killed = e.health <= 0;
      if (killed) e.dying = 1;
      return { hit: true, killed, points: killed ? SCORE.kill + (head ? SCORE.headshot : 0) : 0 };
    },
  }), [camera]);

  useFrame((_, delta) => {
    const ms = Math.min(delta, 0.05) * 1000;
    applyLook(camera);
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const heading = Math.atan2(forward.x, -forward.z);
    let changed = false;

    const t = timer.current;
    t.next -= ms;
    if (t.next <= 0 && enemies.current.size < SPAWN.maxAlive) {
      const id = ++t.count;
      const angle = heading + (id === 1 ? 0 : (Math.random() - 0.5) * 4);
      const dist = THREE.MathUtils.randFloat(SPAWN.near, SPAWN.far);
      enemies.current.set(id, { id, x: Math.sin(angle) * dist, z: -Math.cos(angle) * dist, health: ZOMBIE.health, cooldown: 500, dying: 0, flash: 0 });
      t.next = Math.max(SPAWN.minMs, SPAWN.startMs - id * SPAWN.stepMs);
      changed = true;
    }

    let nearest = Infinity, side = "";
    for (const e of enemies.current.values()) {
      const g = groups.current.get(e.id);
      const dist = Math.hypot(e.x, e.z);
      if (e.dying) {
        e.dying += ms;
        if (e.dying > 700) { enemies.current.delete(e.id); changed = true; }
      } else if (dist > ZOMBIE.attackRange) {
        const step = (ZOMBIE.speed * ms) / 1000 / dist;
        e.x -= e.x * step; e.z -= e.z * step;
      } else if ((e.cooldown -= ms) <= 0) {
        e.cooldown = ZOMBIE.attackMs;
        onDamage(ZOMBIE.attackDamage);
      }
      e.flash = Math.max(0, e.flash - ms);
      if (g) {
        const sway = Math.sin(performance.now() / 180 + e.id);
        g.position.set(e.x, -1.5 + (e.dying ? 0 : Math.abs(sway) * 0.05), e.z);
        g.rotation.set(e.dying ? -Math.min(e.dying / 500, 1) * 1.5 : 0, Math.atan2(-e.x, -e.z), e.dying ? 0 : sway * 0.06, "YXZ");
        g.scale.setScalar(e.flash ? 1.06 : 1);
      }
      let diff = Math.atan2(e.x, -e.z) - heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      if (!e.dying && dist < nearest) { nearest = dist; side = Math.abs(diff) < 0.45 ? "" : diff > 0 ? "right" : "left"; }
    }
    onThreat(side);
    if (changed) setIds([...enemies.current.keys()]);
  });

  return (
    <>
      <hemisphereLight args={["#dfffe0", "#203020", 2]} />
      <directionalLight position={[2, 4, 1]} intensity={1.5} />
      {ids.map((id) => (
        <group key={id} userData={{ id }} position={[0, -99, 0]} ref={(g) => { if (g) groups.current.set(id, g); else groups.current.delete(id); }}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]} raycast={() => null}>
            <circleGeometry args={[0.45, 20]} /><meshBasicMaterial color="black" transparent opacity={0.4} />
          </mesh>
          <Box at={[-0.15, 0.42, 0]} size={[0.2, 0.84, 0.22]} color="#2b3340" />
          <Box at={[0.15, 0.42, 0]} size={[0.2, 0.84, 0.22]} color="#2b3340" />
          <Box at={[0, 1.15, 0]} size={[0.58, 0.66, 0.32]} color="#4a4636" />
          <Box at={[-0.37, 1.34, 0.28]} size={[0.14, 0.14, 0.66]} color="#6f8a5c" />
          <Box at={[0.37, 1.34, 0.28]} size={[0.14, 0.14, 0.66]} color="#6f8a5c" />
          <Box at={[0, 1.68, 0.03]} size={[0.34, 0.38, 0.34]} color="#7d9a66" part="head" />
          <Box at={[-0.08, 1.72, 0.21]} size={[0.07, 0.04, 0.02]} color="#ff2a12" part="head" />
          <Box at={[0.08, 1.72, 0.21]} size={[0.07, 0.04, 0.02]} color="#ff2a12" part="head" />
        </group>
      ))}
    </>
  );
});
