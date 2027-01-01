import { useFrame, useThree } from "@react-three/fiber";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import * as THREE from "three";
import { DEATH, FLOOR, PISTOL, SCORE, SPAWN, ZOMBIE } from "./config";
import { Blood, flashBurst, softDot } from "./effects";
import { createPistol, createZombie, poseZombie, type ZombieRig } from "./models";
import { applyLook } from "./sensors";
import { sound } from "./sound";

export type Shot = { hit: boolean; head: boolean; points: number; killed: boolean };
export type WorldHandle = { shoot: () => Shot };
type Enemy = {
  id: number; x: number; z: number; health: number; cooldown: number;
  /** Milliseconds since death, or 0 while alive. */
  dying: number;
  flinch: number; age: number; groan: number; rig: ZombieRig;
};
type Props = {
  active: boolean;
  /** True when there is no camera picture behind the game, so it draws its own surroundings. */
  night: boolean;
  reloading: boolean;
  empty: boolean;
  onDamage: (n: number) => void;
  onThreat: (side: string) => void;
};

const { lerp, clamp, smoothstep } = THREE.MathUtils;
const ease = (t: number) => t * t * (3 - 2 * t);
const MISS: Shot = { hit: false, head: false, points: 0, killed: false };

/** Reads a colour from app/globals.css so the 3D scene and the page always match. */
const cssColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function Surroundings({ night }: { night: boolean }) {
  const colour = useMemo(() => cssColor("--night"), []);
  const ground = useMemo(() => cssColor("--night-ground"), []);
  return (
    <>
      <hemisphereLight args={["#dfeee6", "#2a2620", night ? 2 : 2.2]} />
      <directionalLight position={[1.5, 3.5, 3]} intensity={night ? 2.2 : 1.8} />
      {night && <><color attach="background" args={[colour]} /><fog attach="fog" args={[colour, 3, 17]} /></>}
      {/* With a camera picture this floor is invisible, but still hides zombies that are below ground.
          It is a plane, not a disc: a vertex directly under the player breaks the perspective maths. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR, 0]} renderOrder={-1} key={night ? "night" : "camera"}>
        <planeGeometry args={[80, 80]} />
        {night ? <meshStandardMaterial color={ground} roughness={1} /> : <meshBasicMaterial colorWrite={false} />}
      </mesh>
    </>
  );
}

export const World = forwardRef<WorldHandle, Props>(function World({ active, night, reloading, empty, onDamage, onThreat }, ref) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const crowd = useRef<THREE.Group>(null);
  const enemies = useRef(new Map<number, Enemy>());
  const timer = useRef({ next: 800, count: 0 });
  const ray = useRef(new THREE.Raycaster());
  const gun = useRef({ kick: 0, flash: 0, reload: 0, turn: 0, time: 0, heading: 0 });
  const light = useRef<THREE.PointLight>(null);

  const kit = useMemo(() => {
    const pistol = createPistol();
    const flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.MeshBasicMaterial({ map: flashBurst(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }),
    );
    flash.position.set(0, 0.018, -0.13);
    pistol.frame.add(flash);
    const hands = new THREE.Group();
    hands.add(pistol.root);
    const shadow = new THREE.MeshBasicMaterial({ color: "black", map: softDot(), transparent: true, opacity: 0.55, depthWrite: false });
    return { pistol, flash, hands, blood: new Blood(FLOOR), shadow, shadowShape: new THREE.CircleGeometry(0.55, 24) };
  }, []);

  useEffect(() => () => {
    kit.blood.dispose();
    for (const m of [kit.shadow, kit.flash.material]) { m.map?.dispose(); m.dispose(); }
    kit.shadowShape.dispose();
    kit.flash.geometry.dispose();
  }, [kit]);

  useImperativeHandle(ref, () => ({
    shoot() {
      gun.current.kick = 1;
      gun.current.flash = 55;
      kit.flash.rotation.z = Math.random() * Math.PI;
      ray.current.setFromCamera(new THREE.Vector2(0, 0), camera);
      const targets = [...enemies.current.values()].filter((e) => !e.dying).flatMap((e) => e.rig.hitboxes);
      const first = ray.current.intersectObjects(targets, false)[0];
      const e = first && enemies.current.get(first.object.userData.id);
      if (!e) return MISS;
      const head = first.object.userData.part === "head";
      e.health -= PISTOL.damage * (head ? PISTOL.headMultiplier : 1);
      e.flinch = 1;
      const killed = e.health <= 0;
      if (killed) {
        e.dying = 1;
        if (head) e.rig.parts.Head.visible = false;
      }
      kit.blood.burst(first.point, head ? 46 : 16, head ? 3.4 : 2);
      return { hit: true, head, killed, points: killed ? SCORE.kill + (head ? SCORE.headshot : 0) : 0 };
    },
  }), [camera, kit]);

  function spawn(heading: number) {
    const id = ++timer.current.count;
    const angle = heading + (id === 1 ? 0 : (Math.random() - 0.5) * 4);
    const dist = THREE.MathUtils.randFloat(SPAWN.near, SPAWN.far);
    const rig = createZombie(id);
    const shadow = new THREE.Mesh(kit.shadowShape, kit.shadow);
    shadow.name = "shadow";
    shadow.rotation.x = -Math.PI / 2;
    crowd.current!.add(rig.root, shadow);
    rig.root.userData.shadow = shadow;
    enemies.current.set(id, {
      id, x: Math.sin(angle) * dist, z: -Math.cos(angle) * dist,
      health: ZOMBIE.health, cooldown: 500, dying: 0, flinch: 0, age: 0, groan: 400, rig,
    });
    timer.current.next = Math.max(SPAWN.minMs, SPAWN.startMs - id * SPAWN.stepMs);
  }

  function remove(e: Enemy) {
    crowd.current!.remove(e.rig.root, e.rig.root.userData.shadow);
    for (const box of e.rig.hitboxes) box.geometry.dispose();
    enemies.current.delete(e.id);
  }

  function updateGun(ms: number, heading: number) {
    const g = gun.current;
    g.time += ms / 1000;
    g.kick = Math.max(0, g.kick - ms / 170);
    g.flash = Math.max(0, g.flash - ms);
    g.reload = reloading ? Math.min(1, g.reload + ms / PISTOL.reloadMs) : 0;
    const turned = Math.atan2(Math.sin(heading - g.heading), Math.cos(heading - g.heading));
    g.heading = heading;
    g.turn = lerp(g.turn, clamp(turned * 2.2, -0.14, 0.14), Math.min(1, ms / 90));

    const wide = smoothstep(size.width / size.height, 0.5, 1.6);
    const r = g.reload;
    const lowered = ease(clamp(r / 0.14, 0, 1)) * ease(clamp((1 - r) / 0.12, 0, 1));
    const kick = g.kick * g.kick;
    const { root, slide, mag } = kit.pistol;
    root.position.set(
      lerp(0.026, 0.085, wide) - g.turn * 0.12,
      lerp(-0.13, -0.094, wide) + Math.sin(g.time * 1.7) * 0.0018 - lowered * 0.012,
      lerp(-0.41, -0.36, wide) + kick * 0.05,
    );
    root.rotation.set(0.05 + kick * 0.24 + lowered * 0.42, lerp(0.05, 0.13, wide) + g.turn * 0.5, lowered * -0.55 + g.turn * 0.6);

    const out = ease(clamp((r - 0.14) / 0.2, 0, 1)) * (1 - ease(clamp((r - 0.42) / 0.2, 0, 1)));
    mag.position.set(0, -0.24 * out, 0.072 * out);
    const rack = r > 0.76 && r < 0.92 ? Math.sin(((r - 0.76) / 0.16) * Math.PI) : 0;
    const locked = empty && r < 0.9 ? 1 : 0;
    slide.position.z = 0.036 * Math.max(clamp(g.kick * 2.2 - 1.1, 0, 1), rack, locked);

    kit.flash.visible = g.flash > 0;
    light.current!.intensity = g.flash > 0 ? 9 : 0;
    kit.hands.position.copy(camera.position);
    kit.hands.quaternion.copy(camera.quaternion);
  }

  useFrame((_, delta) => {
    if (!active) return;
    const ms = Math.min(delta, 0.05) * 1000;
    applyLook(camera);
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const heading = Math.atan2(forward.x, -forward.z);

    timer.current.next -= ms;
    const standing = [...enemies.current.values()].filter((e) => e.dying < DEATH.fallMs).length;
    if (timer.current.next <= 0 && standing < SPAWN.maxAlive) spawn(heading);

    let nearest = Infinity, side = "";
    for (const e of enemies.current.values()) {
      const dist = Math.hypot(e.x, e.z);
      let diff = Math.atan2(e.x, -e.z) - heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      const walking = !e.dying && dist > ZOMBIE.attackRange;
      e.age += ms / 1000;

      if (e.dying) {
        if (e.dying === 1) sound.groan(Math.sin(diff), 1 - dist / SPAWN.far, true);
        e.dying += ms;
        if (e.dying > DEATH.goneMs) { remove(e); continue; }
      } else if (walking) {
        const step = (ZOMBIE.speed * ms) / 1000 / dist;
        e.x -= e.x * step; e.z -= e.z * step;
      } else if ((e.cooldown -= ms) <= 0) {
        e.cooldown = ZOMBIE.attackMs;
        onDamage(ZOMBIE.attackDamage);
      }
      if (!e.dying && (e.groan -= ms) <= 0) {
        e.groan = 2800 + Math.random() * 4500;
        sound.groan(Math.sin(diff), clamp(1 - dist / SPAWN.far, 0, 1));
      }
      e.flinch = Math.max(0, e.flinch - ms / 260);

      const fallen = e.dying ? ease(clamp(e.dying / DEATH.fallMs, 0, 1)) : 0;
      const sink = clamp((e.dying - DEATH.sinkMs) / (DEATH.goneMs - DEATH.sinkMs), 0, 1);
      const rise = 1 - ease(clamp(e.age / 1.1, 0, 1));
      const { root } = e.rig;
      root.position.set(e.x, FLOOR - rise * 1.9 - sink * 0.5 + fallen * 0.12, e.z);
      root.rotation.y = Math.atan2(-e.x, -e.z);
      poseZombie(e.rig, {
        id: e.id, age: e.age, walking, flinch: e.flinch, fallen,
        windup: walking || e.dying ? 0 : 1 - clamp(e.cooldown / ZOMBIE.attackMs, 0, 1),
      });
      const shadow = root.userData.shadow as THREE.Mesh;
      shadow.position.set(e.x, FLOOR + 0.012, e.z);
      shadow.scale.setScalar(Math.max(0.01, (1 - rise) * (1 - sink) * (1 + fallen * 0.5)));

      if (!e.dying && dist < nearest) { nearest = dist; side = Math.abs(diff) < 0.45 ? "" : diff > 0 ? "right" : "left"; }
    }
    onThreat(side);
    kit.blood.update(ms / 1000);
    updateGun(ms, heading);
  });

  return (
    <>
      <Surroundings night={night} />
      <group ref={crowd} />
      <primitive object={kit.blood.points} />
      <primitive object={kit.hands}>
        <pointLight ref={light} position={[0.06, 0, -0.7]} intensity={0} color="#ffc27a" distance={14} />
      </primitive>
    </>
  );
});

/** The zombies standing behind the title and game over screens. */
export function MenuScene() {
  const size = useThree((s) => s.size);
  const camera = useThree((s) => s.camera);
  const wide = size.width > size.height;
  const crowd = useMemo(() => [1, 2, 7, 4].map((id) => ({ id, rig: createZombie(id) })), []);
  const spots = wide
    ? [[0.55, -1.75], [1.9, -3.6], [-0.5, -5.2], [3.4, -6.4]]
    : [[0.05, -2.1], [0.95, -4.2], [-1.05, -4.9], [0.3, -7.5]];
  const age = useRef(3);

  useEffect(() => {
    camera.position.set(0, 0, 0);
    camera.rotation.set(wide ? 0 : -0.14, 0, 0);
  }, [camera, wide]);

  useFrame((_, delta) => {
    age.current += Math.min(delta, 0.05);
    crowd.forEach(({ id, rig }, i) => {
      const [x, z] = spots[i];
      rig.root.position.set(x, FLOOR, z);
      rig.root.rotation.y = Math.atan2(-x, -z);
      poseZombie(rig, { id, age: age.current * 0.7, walking: false, windup: 0, flinch: 0, fallen: 0 });
    });
  });

  return (
    <>
      <Surroundings night />
      <pointLight position={[-1.4, 0.9, -0.6]} intensity={5} color="#ffb27a" distance={7} />
      {crowd.map(({ id, rig }) => <primitive key={id} object={rig.root} />)}
    </>
  );
}
