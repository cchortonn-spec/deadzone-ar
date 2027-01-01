export const PISTOL = { damage: 34, headMultiplier: 3, fireMs: 280, magazine: 12, reserve: 60, reloadMs: 1300 };
export const ZOMBIE = { health: 100, speed: 0.55, attackRange: 1.4, attackMs: 1200, attackDamage: 10 };
export const SPAWN = { startMs: 3500, minMs: 1200, stepMs: 120, maxAlive: 8, near: 7, far: 13 };
export const SCORE = { kill: 100, headshot: 50 };
export const HITBOX = {
  head: { size: [0.3, 0.38, 0.34], at: [0, 0.17, 0.02] },
  torso: { size: [0.56, 0.62, 0.38], at: [0, 0.25, 0.02] },
  legs: { size: [0.46, 0.95, 0.4], at: [0, 0.47, 0] },
} as const;
export const DEATH = { fallMs: 700, sinkMs: 900, goneMs: 1800 };
export const FLOOR = -1.5;
/** Clothing and skin tints, multiplied over the model's own painted colours. */
export const OUTFITS = [
  { Shirt: "#8d9aa6", Trousers: "#4b5563", Skin: "#ffffff" },
  { Shirt: "#a5643f", Trousers: "#57503f", Skin: "#e6ecd2" },
  { Shirt: "#d8d3c4", Trousers: "#3d4a63", Skin: "#d9e6df" },
  { Shirt: "#5f7352", Trousers: "#6b5c47", Skin: "#f2dfd2" },
];
