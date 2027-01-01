import { useFrame, useThree } from "@react-three/fiber";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import * as THREE from "three";
import { DEATH, FLOOR, LEVEL, levelRules, PISTOL, SCORE, SPAWN, ZOMBIE } from "./config";
import { flashBurst, puddle, softDot, Spray } from "./effects";
import { createPistol } from "./models";
import { applyLook } from "./sensors";
import { faceEars, sound, speak, type Mood, type Voice } from "./sound";
import { createZombie, type Fall, footfalls, LANDS, poseFall, poseZombie, strideLength, type ZombieRig } from "./zombie";

export type Shot = { hit: boolean; head: boolean; points: number; killed: boolean };
export type WorldHandle = { shoot: () => Shot };
type Enemy = {
  id: number; x: number; z: number; health: number; rig: ZombieRig;
  /** Seconds since it appeared. */
  age: number;
  /** Milliseconds since death, or 0 while alive. */
  dying: number;
  fall: Fall;
  /** Top speed, and the speed it is actually moving at now. */
  speed: number; pace: number;
  /** Counts up by 1 for every two steps taken. */
  phase: number;
  reach: number; attacking: number; strike: number; lead: 1 | -1;
  flinch: number; flinchSide: number;
  voice: Voice | null; jaw: number; nextVoice: number;
};
type Props = {
  active: boolean;
  /** True when there is no camera picture behind the game, so it draws its own surroundings. */
  night: boolean;
  reloading: boolean;
  empty: boolean;
  onDamage: (n: number) => void;
  onThreat: (side: string) => void;
  onLevel: (level: number) => void;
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

export const World = forwardRef<WorldHandle, Props>(function World({ active, night, reloading, empty, onDamage, onThreat, onLevel }, ref) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const crowd = useRef<THREE.Group>(null);
  const enemies = useRef(new Map<number, Enemy>());
  const timer = useRef({ next: 800, count: 0, played: 0, level: 1, runnerDue: false });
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
    const pool = new THREE.MeshStandardMaterial({ color: cssColor("--blood-pool"), map: puddle(), transparent: true, opacity: 0.88, depthWrite: false, roughness: 0.25 });
    return {
      pistol, flash, hands, shadow, pool, ground: new THREE.PlaneGeometry(1.1, 1.1),
      blood: new Spray(FLOOR, cssColor("--blood"), 0.06), dirt: new Spray(FLOOR - 0.03, cssColor("--dirt"), 0.05),
    };
  }, []);

  useEffect(() => () => {
    kit.blood.dispose();
    kit.dirt.dispose();
    for (const m of [kit.shadow, kit.pool, kit.flash.material]) { m.map?.dispose(); m.dispose(); }
    kit.ground.dispose();
    kit.flash.geometry.dispose();
  }, [kit]);

  // Sends the zombie to the graphics chip before the first one appears, so the game does not freeze for a moment.
  useEffect(() => {
    const sample = createZombie(1);
    scene.add(sample.root);
    gl.compile(scene, camera);
    sample.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      for (const t of [m?.map, m?.normalMap]) if (t) gl.initTexture(t);
    });
    scene.remove(sample.root);
    sample.dispose();
  }, [gl, scene, camera]);

  useEffect(() => {
    const all = enemies.current;
    return () => all.forEach((e) => e.voice?.stop());
  }, []);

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
      e.flinchSide = clamp(e.rig.root.worldToLocal(first.point.clone()).x / 0.1, -1, 1);
      const killed = e.health <= 0;
      if (killed) {
        e.dying = 1;
        // Falling forwards this close would put the body through the camera.
        const close = Math.hypot(e.x, e.z) < 2.6;
        e.fall = close ? "back" : e.rig.traits.runner ? "twist" : head || Math.random() < 0.4 ? "back" : "front";
      }
      say(e, killed ? "death" : "pain");
      kit.blood.burst(first.point, head ? 40 : 18, head ? 2.8 : 1.9);
      return { hit: true, head, killed, points: killed ? SCORE.kill + (head ? SCORE.headshot : 0) : 0 };
    },
  }), [camera, kit]);

  function say(e: Enemy, mood: Mood) {
    const voice = speak(mood, e.x, e.z, e.rig.traits.voice);
    if (!voice) return;
    e.voice?.stop();
    e.voice = voice;
  }

  function spawn(heading: number) {
    const id = ++timer.current.count;
    const rules = levelRules(timer.current.level);
    const runners = [...enemies.current.values()].filter((e) => !e.dying && e.rig.traits.runner).length;
    const runner = timer.current.runnerDue || (runners < rules.maxRunners && Math.random() < rules.runnerChance);
    timer.current.runnerDue = false;
    const angle = heading + (id === 1 ? 0 : (Math.random() - 0.5) * 4);
    const dist = runner ? SPAWN.far : THREE.MathUtils.randFloat(SPAWN.near, SPAWN.far);
    const rig = createZombie(id, runner);
    const flat = (material: THREE.Material) => {
      const mesh = new THREE.Mesh(kit.ground, material);
      mesh.rotation.x = -Math.PI / 2;
      return mesh;
    };
    const shadow = flat(kit.shadow), pool = flat(kit.pool);
    pool.visible = false;
    pool.rotation.z = Math.random() * 6;
    crowd.current!.add(rig.root, shadow, pool);
    rig.root.userData = { shadow, pool };
    const e: Enemy = {
      id, rig, x: Math.sin(angle) * dist, z: -Math.cos(angle) * dist, health: ZOMBIE.health, age: 0, dying: 0, fall: "back",
      speed: (runner ? rules.runSpeed : rules.walkSpeed) * (0.88 + Math.random() * 0.24), pace: 0, phase: Math.random(),
      reach: 0, attacking: 0, strike: 0, lead: id % 2 ? 1 : -1, flinch: 0, flinchSide: 0, voice: null, jaw: 0, nextVoice: 500,
    };
    enemies.current.set(id, e);
    sound.dig(e.x, e.z);
    timer.current.next = rules.spawnMs;
  }

  function remove(e: Enemy) {
    const { shadow, pool } = e.rig.root.userData;
    crowd.current!.remove(e.rig.root, shadow, pool);
    e.rig.dispose();
    enemies.current.delete(e.id);
  }

  /** Stops zombies walking through each other. */
  function spreadOut() {
    const living = [...enemies.current.values()].filter((e) => !e.dying);
    living.forEach((a, i) => {
      for (const b of living.slice(i + 1)) {
        const dx = a.x - b.x, dz = a.z - b.z, gap = Math.hypot(dx, dz);
        if (gap > 0.8 || gap < 0.001) continue;
        const push = ((0.8 - gap) / gap) * 0.06;
        a.x += dx * push; a.z += dz * push;
        b.x -= dx * push; b.z -= dz * push;
      }
    });
  }

  function live(e: Enemy, ms: number, dist: number) {
    const { traits } = e.rig, s = ms / 1000;
    const rise = clamp(e.age / (traits.runner ? 1.3 : 2), 0, 1);
    const close = dist < ZOMBIE.attackRange + (e.attacking > 0.5 ? 0.3 : 0);
    const walking = rise > 0.85 && !close;
    const towards = Math.atan2(-e.x, -e.z);

    // Being shot nearly stops it, then it builds back up to speed.
    const target = walking ? e.speed * (1 - 0.9 * Math.min(1, e.flinch * 1.6)) : 0;
    e.pace = lerp(e.pace, target, Math.min(1, s * (target < e.pace ? 9 : 2.6)));
    // Weaving side to side, less as it gets close. A limp makes each bad step cover less ground.
    const weave = Math.sin(e.age * (traits.runner ? 1.3 : 0.6) + traits.offset) * 0.4 * clamp((dist - 2) / 4, 0, 1);
    const lurch = 1 + traits.limp * 0.45 * Math.cos((e.phase - 0.32) * Math.PI * 2) * -traits.limpSide;
    const moved = e.pace * lurch * s;
    e.x += Math.sin(towards + weave) * moved;
    e.z += Math.cos(towards + weave) * moved;
    const before = footfalls(e.phase);
    e.phase += moved / strideLength(e.pace, traits.runner);
    if (footfalls(e.phase) !== before && dist < 7) {
      sound.step(e.x, e.z, traits.runner, traits.limp > 0.6 && footfalls(e.phase) % 2 === 0);
    }

    e.attacking = clamp(e.attacking + (close ? s * 4 : -s * 4), 0, 1);
    if (close) {
      const was = e.strike;
      e.strike += (ms / ZOMBIE.attackMs) * (1 - e.flinch * 0.9);
      if (was < 0.4 && e.strike >= 0.4) say(e, "snarl");
      if (e.strike >= 1) {
        e.strike = 0;
        e.lead = e.lead === 1 ? -1 : 1;
        onDamage(ZOMBIE.attackDamage);
      }
    } else if (e.attacking === 0) e.strike = 0.15;
    e.reach = lerp(e.reach, clamp((5 - dist) / 2.6, 0, 1), Math.min(1, s * 2));
    e.flinch = Math.max(0, e.flinch - ms / 520);

    if ((e.nextVoice -= ms) <= 0) {
      e.nextVoice = (traits.runner ? 1900 : 3600) + Math.random() * 3800;
      if (!e.voice?.playing()) say(e, traits.runner ? "snarl" : dist < 4 && Math.random() < 0.6 ? "gurgle" : "moan");
    }
    if (rise < 0.6 && Math.random() < s * 22) kit.dirt.burst(new THREE.Vector3(e.x, FLOOR, e.z), 3, 1.7, 0.6);

    e.rig.root.position.set(e.x, FLOOR - (1 - smoothstep(rise, 0, 0.9)) * 1.85, e.z);
    e.rig.root.rotation.y = towards + weave * 0.8;
    poseZombie(e.rig, { ...e, rise });
    return rise;
  }

  function die(e: Enemy, ms: number) {
    const land = LANDS[e.fall], before = e.dying;
    e.dying += ms;
    // A runner's weight keeps carrying it forwards as it goes down.
    const carry = e.fall === "back" ? 0 : Math.max(0, 1 - e.dying / (land * 1.25));
    const { root } = e.rig;
    e.x += Math.sin(root.rotation.y) * e.pace * carry * (ms / 1000);
    e.z += Math.cos(root.rotation.y) * e.pace * carry * (ms / 1000);
    if (before < land && e.dying >= land) {
      sound.thud(e.x, e.z);
      kit.dirt.burst(new THREE.Vector3(e.x, FLOOR + 0.02, e.z), 10, 1, 0.9);
    }
    const sink = smoothstep(e.dying, DEATH.lieMs, DEATH.goneMs);
    root.position.set(e.x, lerp(root.position.y, FLOOR, 0.2) - sink * 0.06, e.z);
    if (sink > 0) root.position.y = FLOOR - sink * 0.5;
    poseFall(e.rig, e.fall, e.dying);

    const pool = root.userData.pool as THREE.Mesh;
    const spread = smoothstep(e.dying, land, land + 2600);
    pool.visible = spread > 0;
    if (pool.visible) {
      const chest = e.rig.bones.Chest.getWorldPosition(new THREE.Vector3());
      pool.position.set(chest.x, FLOOR + 0.008 + (e.id % 9) * 0.0008, chest.z);
      pool.scale.setScalar(Math.max(0.01, spread * 0.95 * (1 - sink)));
    }
    return sink;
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

    faceEars(forward.x, forward.z);

    const clock = timer.current;
    clock.next -= ms;
    clock.played += ms / 1000;
    const level = 1 + Math.floor(clock.played / LEVEL.seconds);
    if (level !== clock.level) { clock.level = level; clock.runnerDue = true; sound.level(); onLevel(level); }
    const standing = [...enemies.current.values()].filter((e) => !e.dying).length;
    if (clock.next <= 0 && standing < levelRules(level).maxAlive) spawn(heading);
    spreadOut();

    let soonest = Infinity, side = "";
    for (const e of enemies.current.values()) {
      const dist = Math.hypot(e.x, e.z);
      e.age += ms / 1000;
      e.voice?.move(e.x, e.z);
      // Without sound the mouth still moves, slowly.
      const mouth = e.voice ? e.voice.level() : Math.max(0, Math.sin(e.age * 1.3)) * 0.5;
      e.jaw = lerp(e.jaw, mouth, Math.min(1, ms / 60));

      const shadow = e.rig.root.userData.shadow as THREE.Mesh;
      shadow.position.set(e.x, FLOOR + 0.006, e.z);
      if (e.dying) {
        const sink = die(e, ms);
        const chest = e.rig.bones.Chest.getWorldPosition(new THREE.Vector3());
        shadow.position.set((e.x + chest.x) / 2, FLOOR + 0.006, (e.z + chest.z) / 2);
        shadow.scale.setScalar(Math.max(0.01, (1 - sink) * 1.3));
        if (e.dying > DEATH.goneMs) remove(e);
        continue;
      }
      shadow.scale.setScalar(Math.max(0.01, live(e, ms, dist)));

      // Warn about whichever will arrive first, so a runner counts before a closer walker.
      const arrives = dist / e.speed;
      if (arrives < soonest) {
        soonest = arrives;
        let diff = Math.atan2(e.x, -e.z) - heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        side = Math.abs(diff) < 0.45 ? "" : diff > 0 ? "right" : "left";
      }
    }
    onThreat(side);
    kit.blood.update(ms / 1000);
    kit.dirt.update(ms / 1000);
    updateGun(ms, heading);
  });

  return (
    <>
      <Surroundings night={night} />
      <group ref={crowd} />
      <primitive object={kit.blood.points} />
      <primitive object={kit.dirt.points} />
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
  const crowd = useMemo(() => [5, 2, 8, 4].map((id) => ({ id, rig: createZombie(id) })), []);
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
      const jaw = Math.max(0, Math.sin(age.current * 0.9 + id * 2)) * 0.7;
      poseZombie(rig, { age: age.current, phase: 0.2, pace: 0, reach: 0.25, attacking: 0, strike: 0, lead: 1, flinch: 0, flinchSide: 0, jaw, rise: 1 });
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
