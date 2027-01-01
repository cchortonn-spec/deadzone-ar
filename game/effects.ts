import * as THREE from "three";

function canvasTexture(size: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function softDot() {
  return canvasTexture(64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.45, "rgba(255,255,255,.7)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  });
}

export function flashBurst() {
  return canvasTexture(128, (c) => {
    c.translate(64, 64);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 62);
    g.addColorStop(0, "#fffbe8");
    g.addColorStop(0.25, "#ffd27a");
    g.addColorStop(0.6, "rgba(255,120,30,.55)");
    g.addColorStop(1, "rgba(255,80,10,0)");
    c.fillStyle = g;
    c.beginPath();
    for (let i = 0; i < 14; i++) {
      const r = i % 2 ? 20 : 44 + ((i * 29) % 18);
      const a = (i / 14) * Math.PI * 2;
      c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    c.fill();
  });
}

/** An uneven puddle, so blood on the ground does not look like a perfect circle. */
export function puddle() {
  return canvasTexture(128, (c) => {
    c.translate(64, 64);
    c.filter = "blur(2px)";
    c.fillStyle = "#fff";
    c.beginPath();
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2;
      const r = 42 + Math.sin(a * 3 + 1) * 7 + Math.sin(a * 5) * 5 + Math.sin(a * 11 + 2) * 2.5;
      c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    c.fill();
  });
}

const COUNT = 180;

/** A fixed pool of droplets or dirt, reused so the game never creates new objects while playing. */
export class Spray {
  readonly points: THREE.Points;
  private at = new Float32Array(COUNT * 3).fill(-99);
  private speed = new Float32Array(COUNT * 3);
  private next = 0;

  constructor(private floor: number, color: string, size: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.at, 3));
    const material = new THREE.PointsMaterial({ color, size, map: softDot(), alphaTest: 0.35, transparent: true });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
  }

  burst(from: THREE.Vector3, amount: number, force: number, spread = 0) {
    for (let n = 0; n < amount; n++) {
      const i = this.next * 3;
      this.next = (this.next + 1) % COUNT;
      const x = (Math.random() - 0.5) * spread, z = (Math.random() - 0.5) * spread;
      this.at.set([from.x + x, from.y, from.z + z], i);
      this.speed.set([(Math.random() - 0.5) * force, (Math.random() * 0.8 + 0.1) * force, (Math.random() - 0.5) * force], i);
    }
  }

  update(seconds: number) {
    for (let i = 0; i < COUNT * 3; i += 3) {
      if (this.at[i + 1] < this.floor) { this.at[i + 1] = -99; continue; }
      this.speed[i + 1] -= 9.8 * seconds;
      for (let k = 0; k < 3; k++) this.at[i + k] += this.speed[i + k] * seconds;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }

  dispose() {
    const material = this.points.material as THREE.PointsMaterial;
    material.map?.dispose();
    material.dispose();
    this.points.geometry.dispose();
  }
}
