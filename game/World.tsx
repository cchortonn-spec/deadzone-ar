import { useFrame, useThree } from "@react-three/fiber";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import * as THREE from "three";
import { DAMAGE, DEATH, FLOOR, LEVEL, levelRules, LOST, PISTOL, QUICK, SCORE, SPAWN, ZOMBIE } from "./config";
import { flashBurst, leafShape, Litter, puddle, Smoke, softDot, Spray } from "./effects";
import { createPistol } from "./models";
import { cssValue, drawnCovers, Hideouts, Surroundings, Woods } from "./Scenery";
import { around, cameraFov, type Cover, measure, Scout } from "./scout";
import { applyLook, applyWalk, walk } from "./sensors";
import { faceEars, sound, speak, type Mood, type Voice } from "./sound";
import { createZombie, type Fall, footfalls, LANDS, poseFall, poseZombie, strideLength, type ZombieRig } from "./zombie";

export type Shot = { hit: boolean; head: boolean; points: number; killed: boolean; /** Seconds it took to kill, when quick enough for the bonus. */ quick: number | null };
export type WorldHandle = { shoot: () => Shot };
type Spot = { x: number; z: number };
type Enemy = {
  id: number; x: number; z: number; health: number; rig: ZombieRig;
  /** Milliseconds left waiting behind a tree, then how long it has been in view in seconds. */
  hidden: number; seen: number;
  /** True if it claws its way out of the ground, because there was no tree to hide behind. */
  climbs: boolean;
  /** Places to run to before coming for you, such as round the side of a tree. */
  route: Spot[]; routeTime: number;
  /** Which way it is running. */
  facing: number;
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
  video: React.RefObject<HTMLVideoElement | null>;
  /** True when there is no camera picture behind the game, so it draws its own surroundings. */
  night: boolean;
  reloading: boolean;
  empty: boolean;
  onDamage: (n: number) => void;
  onThreat: (side: string) => void;
  onLevel: (level: number) => void;
  /** How many real trees the camera has found. */
  onTrees: (count: number) => void;
  /** How many whole metres the player has walked. */
  onWalked: (metres: number) => void;
};

const { lerp, clamp, smoothstep } = THREE.MathUtils;
const ease = (t: number) => t * t * (3 - 2 * t);
const MISS: Shot = { hit: false, head: false, points: 0, killed: false, quick: null };
/** Metres from the player. */
const away = (s: Spot) => Math.hypot(s.x - walk.x, s.z - walk.z);
const LEAVES = ["--leaf-1", "--leaf-2", "--leaf-3", "--leaf-4"];
const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const World = forwardRef<WorldHandle, Props>(function World({ active, video, night, reloading, empty, onDamage, onThreat, onLevel, onTrees, onWalked }, ref) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const crowd = useRef<THREE.Group>(null);
  const enemies = useRef(new Map<number, Enemy>());
  const timer = useRef({ next: night ? 1200 : 2600, count: 0, played: 0, level: 1, runnerDue: false, mist: 0, leaf: 0, trees: 0, metres: 0 });
  const trunks = useRef<THREE.Object3D[]>([]);
  const keepTrunks = useCallback((list: THREE.Object3D[]) => { trunks.current = list; }, []);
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
    const pool = new THREE.MeshStandardMaterial({ color: cssValue("--blood-pool"), map: puddle(), transparent: true, opacity: 0.88, depthWrite: false, roughness: 0.25 });
    return {
      pistol, flash, hands, shadow, pool, ground: new THREE.PlaneGeometry(1.1, 1.1),
      scout: new Scout(), drawn: night ? drawnCovers() : null, hideouts: new Hideouts(), smoke: new Smoke(),
      leaves: new Litter(leafShape(), new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 90, FLOOR, { gravity: 3.2, drag: 2.4, flutter: 5, bounce: 0, stays: 3 }, LEAVES.map(cssValue)),
      cases: new Litter(new THREE.CylinderGeometry(0.003, 0.003, 0.012, 7), new THREE.MeshStandardMaterial({ color: cssValue("--brass"), metalness: 0.7, roughness: 0.3 }), 10, FLOOR, { gravity: 9.8, drag: 0, flutter: 0, bounce: 0.35, stays: 4 }),
      chips: new Spray(FLOOR, cssValue("--bark"), 0.035),
      blood: new Spray(FLOOR, cssValue("--blood"), 0.06), dirt: new Spray(FLOOR - 0.03, cssValue("--dirt"), 0.05),
    };
  }, [night]);

  useEffect(() => () => {
    for (const k of [kit.blood, kit.dirt, kit.chips, kit.smoke, kit.leaves, kit.cases, kit.hideouts]) k.dispose();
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
      const muzzle = kit.flash.getWorldPosition(at(0, 0, 0)), way = ray.current.ray.direction;
      const right = at(1, 0, 0).applyQuaternion(camera.quaternion);
      kit.smoke.puff(muzzle, { color: cssValue("--smoke"), amount: 3, size: 0.05, grow: 5, life: 0.7, alpha: 0.28, rise: 0.25, drift: 0.2 });
      kit.cases.toss(muzzle.clone().addScaledVector(way, -0.12), 1, 0.5, 0, right.multiplyScalar(1.3).add(at(0, 1.1, 0)));
      setTimeout(sound.casing, 620);

      const targets = [...enemies.current.values()].filter((e) => !e.dying && e.hidden <= 0).flatMap((e) => e.rig.hitboxes);
      const first = ray.current.intersectObjects(targets, false)[0];
      const tree = ray.current.intersectObjects(night ? trunks.current : [kit.hideouts.mesh], false)[0];
      const e = first && enemies.current.get(first.object.userData.id);
      if (!e || (tree && tree.distance < first.distance)) {
        if (tree) {
          const near = tree.point.addScaledVector(way, -0.05);
          kit.chips.burst(near, 14, 2);
          kit.smoke.puff(near, { color: cssValue("--bark"), amount: 3, size: 0.18, life: 0.6, alpha: 0.4 });
          sound.bark(near.x, near.z);
        } else if (way.y < -0.05) {
          const ground = ray.current.ray.at((FLOOR - camera.position.y) / way.y, at(0, 0, 0));
          kit.dirt.burst(ground, 12, 2.2);
          kit.smoke.puff(ground, { color: cssValue("--dirt"), amount: 3, size: 0.25, life: 0.8, alpha: 0.4, rise: 0.5 });
          if (leafy()) kit.leaves.toss(ground, 4, 1.8, 0.2);
        }
        return MISS;
      }
      const head = first.object.userData.part === "head";
      e.health -= PISTOL.damage * (head ? PISTOL.headMultiplier : 1);
      e.flinch = 1;
      e.flinchSide = clamp(e.rig.root.worldToLocal(first.point.clone()).x / 0.1, -1, 1);
      const killed = e.health <= 0;
      if (killed) {
        e.dying = 1;
        // Falling forwards this close would put the body through the camera.
        const close = away(e) < (e.rig.traits.runner ? 3.4 : 2.6);
        e.fall = close ? "back" : e.rig.traits.runner ? "twist" : head || Math.random() < 0.4 ? "back" : "front";
      }
      say(e, killed ? "death" : "pain");
      kit.blood.burst(first.point, head ? 34 : 16, head ? 2.8 : 1.9);
      kit.smoke.puff(first.point, { color: cssValue("--blood-mist"), amount: head ? 6 : 3, size: head ? 0.22 : 0.15, grow: 2.6, life: 0.5, alpha: 0.6, rise: 0.1, drift: 0.9 });
      const quick = killed && e.seen <= QUICK ? e.seen : null;
      return { hit: true, head, killed, quick, points: killed ? SCORE.kill + (head ? SCORE.headshot : 0) + (quick === null ? 0 : SCORE.quick) : 0 };
    },
  }), [camera, kit, night]);

  /** Places a zombie could be hiding right now. */
  const covers = () => kit.drawn ?? kit.scout.trees;
  /** Leaves only fly about when there are trees around to drop them. */
  const leafy = () => night || kit.scout.trees.length > 1;

  function say(e: Enemy, mood: Mood) {
    const voice = speak(mood, e.x, e.z, e.rig.traits.voice);
    if (!voice) return;
    e.voice?.stop();
    e.voice = voice;
  }

  function spawn(heading: number) {
    const clock = timer.current, id = ++clock.count;
    const rules = levelRules(clock.level);
    const alive = [...enemies.current.values()].filter((e) => !e.dying);
    const runner = clock.runnerDue || (alive.filter((e) => e.rig.traits.runner).length < rules.maxRunners && Math.random() < rules.runnerChance);
    clock.runnerDue = false;

    // Backing away is not safe either: from level 2, some come up behind you.
    if (clock.level > 1 && kit.scout.backing && walk.pace > 0.3 && Math.random() < 0.5) heading += Math.PI;
    // The first one is always somewhere the player can already see.
    const arc = id === 1 ? 0.9 : rules.arc;
    const free = covers().filter((c) => c.rest <= 0 && c.dist < (id === 1 ? 10 : 15) && Math.abs(around(c.yaw - heading)) < arc / 2);
    const cover: Cover | undefined = free[Math.floor(Math.random() * free.length)];
    let angle = heading + (id === 1 ? 0 : (Math.random() - 0.5) * arc);
    let dist = runner ? SPAWN.far : THREE.MathUtils.randFloat(SPAWN.near, SPAWN.far);
    const route: Spot[] = [];
    if (cover) {
      cover.rest = 4000;
      angle = cover.yaw;
      dist = Math.max(cover.dist + 0.7, 7);
      const side = Math.random() < 0.5 ? 1 : -1, edge = dist * Math.tan(cover.width / 2) + 0.55;
      const beside = (out: number, across: number) => ({
        x: walk.x + Math.sin(angle) * out + Math.cos(angle) * across * side, z: walk.z - Math.cos(angle) * out + Math.sin(angle) * across * side,
      });
      route.push(beside(dist - 0.1, edge));
      // Some cut across in front of you first, which makes them harder to hit.
      if (clock.level > 1 && Math.random() < 0.35) route.push(beside(dist - 2.2, edge + 1.5 + Math.random() * 2));
    }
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
    rig.root.visible = shadow.visible = !cover;
    const x = walk.x + Math.sin(angle) * dist, z = walk.z - Math.cos(angle) * dist, first = route[0] ?? walk;
    const e: Enemy = {
      id, rig, x, z, health: ZOMBIE.health, age: 0, dying: 0, fall: "back",
      speed: (runner ? rules.runSpeed : rules.walkSpeed) * (0.88 + Math.random() * 0.24), pace: 0, phase: Math.random(),
      reach: 0, attacking: 0, strike: 0, lead: id % 2 ? 1 : -1, flinch: 0, flinchSide: 0, voice: null, jaw: 0, nextVoice: 500,
      hidden: cover ? rules.warnMs : 0, seen: 0, climbs: !cover, route, routeTime: 0, facing: Math.atan2(first.x - x, first.z - z),
    };
    enemies.current.set(id, e);
    if (cover) sound.rustle(e.x, e.z, rules.warnMs / 1000 + 0.25);
    else sound.dig(e.x, e.z);
    clock.next = Math.random() < rules.pairChance ? 260 : rules.spawnMs * (0.75 + Math.random() * 0.5);
  }

  /** Waits behind the tree, shaking the leaves, then bursts out. */
  function wait(e: Enemy, ms: number) {
    // Walk right up to its hiding place and it will not wait any longer.
    e.hidden = away(e) < 4 ? 0 : e.hidden - ms;
    const beside = e.route[0];
    if (Math.random() < ms / 130) kit.leaves.toss(at(lerp(e.x, beside.x, 0.7), FLOOR + 0.3 + Math.random() * 1.2, lerp(e.z, beside.z, 0.7)), 1, 1, 0.5);
    if (e.hidden > 0) return;
    e.rig.root.visible = e.rig.root.userData.shadow.visible = true;
    kit.leaves.toss(at(beside.x, FLOOR + 0.2, beside.z), 12, 2.6, 0.9);
    kit.smoke.puff(at(beside.x, FLOOR + 0.5, beside.z), { color: haze(), amount: 5, size: 1.1, grow: 1.8, life: 1.3, alpha: 0.3, spread: 0.8 });
    say(e, e.rig.traits.runner ? "snarl" : "moan");
  }

  /** The colour of distant air, so mist matches the real surroundings. */
  const haze = () => (night ? cssValue("--mist") : kit.scout.mood.haze.clone().multiplyScalar(0.75));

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

  /** Steers a zombie round tree trunks instead of through them. */
  function dodge(e: Enemy) {
    for (const c of covers()) {
      const gap = Math.hypot(e.x - c.x, e.z - c.z), room = Math.min(0.5, (c.width * c.dist) / 2) + 0.35;
      if (gap > room || gap < 0.001) continue;
      const push = (room - gap) / gap;
      e.x += (e.x - c.x) * push; e.z += (e.z - c.z) * push;
      // Slides sideways too, or a trunk directly in its way would stop it dead.
      const side = Math.sin(e.facing) * (c.z - e.z) - Math.cos(e.facing) * (c.x - e.x) > 0 ? 1 : -1;
      e.x += Math.cos(e.facing) * 0.03 * side; e.z -= Math.sin(e.facing) * 0.03 * side;
    }
  }

  function live(e: Enemy, ms: number, dist: number) {
    const { traits } = e.rig, { runner } = traits, s = ms / 1000;
    const rise = e.climbs ? clamp(e.age / (runner ? 0.9 : 1.8), 0, 1) : 1;
    if (rise > 0.3) e.seen += s;
    const close = dist < ZOMBIE.attackRange + (e.attacking > 0.5 ? 0.3 : 0);
    const walking = rise > 0.85 && !close;

    e.routeTime += s;
    if (e.route[0] && (Math.hypot(e.route[0].x - e.x, e.route[0].z - e.z) < 0.45 || e.routeTime > 2.5)) { e.route.shift(); e.routeTime = 0; }
    const goal = e.route[0] ?? walk;
    // Weaving side to side, less as it gets close.
    const weave = Math.sin(e.age * (runner ? 1.9 : 0.6) + traits.offset) * (runner ? 0.28 : 0.4) * clamp((dist - 2.5) / 4, 0, 1);
    const turn = around(Math.atan2(goal.x - e.x, goal.z - e.z) + (e.route.length ? 0 : weave) - e.facing);
    const agile = (runner ? 7 : 3.5) * (dist < 2.5 ? 2 : 1) * s;
    e.facing += clamp(turn, -agile, agile);

    // Being shot knocks it off its stride, then it builds back up to speed.
    // Shufflers hurry when you walk off, so you cannot simply stroll away from them.
    const hurry = runner ? e.speed : Math.max(e.speed, Math.min(1.8, e.speed * (1 + clamp((dist - 3) / 5, 0, 1) * Math.min(1, walk.pace))));
    const target = walking ? hurry * (1 - (runner ? 0.65 : 0.9) * Math.min(1, e.flinch * 1.6)) : 0;
    e.pace = lerp(e.pace, target, Math.min(1, s * (target < e.pace ? 9 : runner ? 5 : 2.6)));
    // A limp makes each bad step cover less ground.
    const lurch = 1 + traits.limp * 0.45 * Math.cos((e.phase - 0.32) * Math.PI * 2) * -traits.limpSide;
    const moved = e.pace * lurch * s;
    e.x += Math.sin(e.facing) * moved;
    e.z += Math.cos(e.facing) * moved;
    if (!e.route.length) dodge(e);
    const now = Math.max(0.001, away(e));
    if (now < 1) { e.x = walk.x + (e.x - walk.x) / now; e.z = walk.z + (e.z - walk.z) / now; }
    const before = footfalls(e.phase);
    e.phase += moved / strideLength(e.pace, runner);
    if (footfalls(e.phase) !== before && dist < 12) {
      sound.step(e.x, e.z, runner, traits.limp > 0.6 && footfalls(e.phase) % 2 === 0);
      if (runner) {
        kit.dirt.burst(at(e.x, FLOOR + 0.02, e.z), 2, 1.3, 0.2);
        if (leafy()) kit.leaves.toss(at(e.x, FLOOR + 0.05, e.z), 2, 1.6, 0.3);
      }
    }

    // Runners leap the last few steps, so the blow lands as they reach you. This is the last chance to stop one.
    const leaping = runner && !close && !e.route.length && dist < 3.3 && e.flinch < 0.5;
    e.attacking = clamp(e.attacking + (close || leaping ? s * 5 : -s * 4), 0, 1);
    if (leaping) e.strike = Math.max(e.strike, clamp(1 - (dist - ZOMBIE.attackRange) / 2, 0.3, 0.96));
    else if (close) {
      const was = e.strike;
      e.strike += (ms / ZOMBIE.attackMs) * (1 - e.flinch * 0.9);
      if (was < 0.4 && e.strike >= 0.4) say(e, "snarl");
      if (e.strike >= 1) {
        e.strike = 0;
        e.lead = e.lead === 1 ? -1 : 1;
        onDamage(runner ? DAMAGE.runner : DAMAGE.walker);
      }
    } else if (e.attacking === 0) e.strike = 0.15;
    e.reach = lerp(e.reach, clamp((5 - dist) / 2.6, 0, 1), Math.min(1, s * 2));
    e.flinch = Math.max(0, e.flinch - ms / (runner ? 380 : 520));

    if ((e.nextVoice -= ms) <= 0) {
      e.nextVoice = (traits.runner ? 1900 : 3600) + Math.random() * 3800;
      if (!e.voice?.playing()) say(e, traits.runner ? "snarl" : dist < 4 && Math.random() < 0.6 ? "gurgle" : "moan");
    }
    // Real ground is never flat, so low mist hides where their feet meet it.
    if (!night && Math.random() < s * 5) kit.smoke.puff(at(e.x, FLOOR + 0.12, e.z), { color: haze(), amount: 1, size: 0.9, grow: 1.5, life: 0.9, alpha: 0.3, spread: 0.4, rise: 0.05 });
    if (rise < 0.6 && Math.random() < s * 22) kit.dirt.burst(at(e.x, FLOOR, e.z), 3, 1.7, 0.6);

    e.rig.root.position.set(e.x, FLOOR - (1 - smoothstep(rise, 0, 0.9)) * 1.85, e.z);
    e.rig.root.rotation.y = e.facing;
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
      kit.dirt.burst(at(e.x, FLOOR + 0.02, e.z), 10, 1, 0.9);
      kit.smoke.puff(at(e.x, FLOOR + 0.1, e.z), { color: cssValue("--dirt"), amount: 4, size: 0.5, life: 1, alpha: 0.35, spread: 0.9 });
      if (leafy()) kit.leaves.toss(at(e.x, FLOOR + 0.05, e.z), 9, 1.7, 1.3);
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
    // The view may be zoomed to match the camera lens. This keeps the pistol the same size on screen.
    const zoom = Math.tan((camera.fov * Math.PI) / 360) / Math.tan((65 * Math.PI) / 360);
    kit.hands.scale.set(zoom, zoom, 1);
  }

  /** Keeps the trees, mist and falling leaves going, and looks for real trees when the camera is on. */
  function updateSurroundings(ms: number, heading: number) {
    const clock = timer.current, film = video.current;
    const fov = night ? lerp(65, 48, smoothstep(camera.aspect, 0.6, 1.6)) : film?.videoWidth ? cameraFov(film, size.width, size.height) : 65;
    if (Math.abs(camera.fov - fov) > 0.1) { camera.fov = fov; camera.updateProjectionMatrix(); }
    if (kit.drawn) for (const c of kit.drawn) c.rest -= ms;
    else {
      if (film) kit.scout.look(film, camera, heading, ms, walk);
      measure(kit.scout.covers, walk);
      const { trees } = kit.scout, metres = Math.floor(walk.metres);
      kit.hideouts.update(trees);
      if (trees.length !== clock.trees) { clock.trees = trees.length; onTrees(trees.length); }
      if (metres !== clock.metres) { clock.metres = metres; onWalked(metres); }
    }
    const ahead = (spread: number, near: number, far: number, y: number) => {
      const a = heading + (Math.random() - 0.5) * spread, d = near + Math.random() * (far - near);
      return at(walk.x + Math.sin(a) * d, y, walk.z - Math.cos(a) * d);
    };
    if ((clock.mist -= ms) <= 0) {
      clock.mist = 420;
      kit.smoke.puff(ahead(3, 5, 13, FLOOR + 0.35), { color: haze(), amount: 1, size: 2.8, grow: 1.5, life: 7, alpha: 0.17, rise: 0.03, drift: 0.5 });
    }
    if ((clock.leaf -= ms) <= 0) {
      clock.leaf = 650;
      if (leafy()) kit.leaves.toss(ahead(1.6, 2.5, 8, 2.2), 1, 0.3);
    }
  }

  useFrame((_, delta) => {
    if (!active) return;
    const ms = Math.min(delta, 0.05) * 1000;
    applyLook(camera);
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const heading = Math.atan2(forward.x, -forward.z);

    // Without the camera you cannot see where you are going, so steps only count when it is on.
    if (!night) applyWalk(camera, heading, kit.scout.backing, ms);
    faceEars(forward.x, forward.z, walk);
    updateSurroundings(ms, heading);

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
      const dist = away(e);
      // One left far behind gives up, which makes room for another closer to you.
      if (dist > LOST && !e.dying) { e.voice?.stop(); remove(e); continue; }
      e.age += ms / 1000;
      e.voice?.move(e.x, e.z);
      if (e.hidden > 0) wait(e, ms);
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
      if (e.hidden <= 0) shadow.scale.setScalar(Math.max(0.01, live(e, ms, dist)));

      // Warn about whichever will arrive first, so a runner counts before a closer walker.
      const arrives = dist / e.speed + e.hidden / 1000;
      if (arrives < soonest) {
        soonest = arrives;
        const diff = around(Math.atan2(e.x - walk.x, walk.z - e.z) - heading);
        // Only warn when it is outside what the screen can show.
        const edge = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
        side = Math.abs(diff) < edge ? "" : diff > 0 ? "right" : "left";
      }
    }
    onThreat(side);
    kit.blood.update(ms / 1000);
    kit.dirt.update(ms / 1000);
    kit.chips.update(ms / 1000);
    kit.leaves.update(ms / 1000);
    kit.cases.update(ms / 1000);
    kit.smoke.update(ms / 1000, (size.height * gl.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360)));
    updateGun(ms, heading);
  });

  return (
    <>
      <Surroundings night={night} mood={kit.scout.mood} />
      {night ? <Woods onReady={keepTrunks} /> : <primitive object={kit.hideouts.mesh} />}
      <group ref={crowd} />
      {[kit.chips.points, kit.leaves.mesh, kit.cases.mesh, kit.smoke.points].map((o) => <primitive key={o.uuid} object={o} />)}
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
      <Woods />
      <pointLight position={[-1.4, 0.9, -0.6]} intensity={4} color="#ffb27a" distance={7} />
      {crowd.map(({ id, rig }) => <primitive key={id} object={rig.root} />)}
    </>
  );
}
