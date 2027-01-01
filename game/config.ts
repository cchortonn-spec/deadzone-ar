export const PISTOL = { damage: 34, headMultiplier: 3, fireMs: 240, magazine: 12, reserve: 60, reloadMs: 1100 };
export const ZOMBIE = { health: 100, attackRange: 1.3, attackMs: 1100 };
export const DAMAGE = { walker: 15, runner: 20 };
/** Where zombies appear when there is no tree to hide behind. */
export const SPAWN = { near: 7, far: 11 };

/** Zombies give up once you have walked this many metres away from them. */
export const LOST = 20;

/** The game moves up a level this often. Each new level hands you this much ammo and health. */
export const LEVEL = { seconds: 20, ammo: 30, health: 15 };

/** How hard each level is. Speeds are metres a second: 1.4 is a normal walk, 4 is a fast run. */
export function levelRules(level: number) {
  const up = level - 1;
  return {
    spawnMs: Math.max(950, 2450 - up * 150),
    maxAlive: Math.min(9, 3 + Math.ceil(level * 0.7)),
    walkSpeed: Math.min(1.4, 0.75 + up * 0.08),
    runSpeed: Math.min(5, 2.8 + up * 0.2),
    runnerChance: Math.min(0.9, 0.35 + up * 0.1),
    maxRunners: Math.min(5, 1 + Math.floor((up + 1) / 2)),
    /** How long the leaves rustle before one bursts out. */
    warnMs: Math.max(350, 1000 - up * 70),
    /** How far round they can appear, in radians. About 6.3 is all the way round you. */
    arc: Math.min(6.3, 2 + up * 0.55),
    /** Chance that a second zombie comes out right behind the first. */
    pairChance: level < 3 ? 0 : Math.min(0.4, 0.06 + up * 0.03),
  };
}

export const SCORE = { kill: 100, headshot: 50, quick: 50 };
/** Kill a zombie within this many seconds of it showing itself for the quick bonus. */
export const QUICK = 1.2;
/** Target boxes: size and centre, in metres from the bone each one follows. */
export const HITBOX = {
  Head: { part: "head", size: [0.25, 0.31, 0.29], at: [0, 0.095, 0.01] },
  Chest: { part: "torso", size: [0.46, 0.52, 0.34], at: [0, 0.06, 0] },
  Hips: { part: "legs", size: [0.42, 1, 0.36], at: [0, -0.43, 0] },
} as const;
export const DEATH = { lieMs: 4200, goneMs: 5600 };
export const FLOOR = -1.5;
/** Clothing and skin tints, multiplied over the model's own painted colours. */
export const OUTFITS = [
  { Shirt: "#7f94a8", Trousers: "#3f4859", Skin: "#ffffff" },
  { Shirt: "#a8583a", Trousers: "#5a5344", Skin: "#e9ecd6" },
  { Shirt: "#f0ead8", Trousers: "#37445e", Skin: "#dbe4e4" },
  { Shirt: "#66794f", Trousers: "#77664d", Skin: "#f0dccb" },
  { Shirt: "#4c4a55", Trousers: "#8a8472", Skin: "#e6e2d0" },
];
