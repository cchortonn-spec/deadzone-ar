export const PISTOL = { damage: 34, headMultiplier: 3, fireMs: 280, magazine: 12, reserve: 60, reloadMs: 1300 };
export const ZOMBIE = { health: 100, attackRange: 1.3, attackMs: 1300, attackDamage: 10 };
export const SPAWN = { near: 7, far: 12 };

/** The game moves up a level this often, and each new level hands you this much ammo. */
export const LEVEL = { seconds: 25, ammo: 30 };

/** How hard each level is. Distances are metres, so 0.5 is half a metre a second. */
export function levelRules(level: number) {
  const up = level - 1;
  return {
    spawnMs: Math.max(1000, 3300 - up * 260),
    maxAlive: Math.min(10, 4 + level),
    walkSpeed: Math.min(0.85, 0.5 + up * 0.04),
    runSpeed: Math.min(1.6, 1 + up * 0.07),
    /** Chance that a new zombie is a runner. Level 1 has none. */
    runnerChance: Math.min(0.5, up * 0.13),
    maxRunners: Math.min(4, Math.ceil(up / 2)),
  };
}

export const SCORE = { kill: 100, headshot: 50 };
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
