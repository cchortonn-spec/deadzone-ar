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

type Puff = {
  color: THREE.ColorRepresentation; amount: number; size: number; life: number; alpha: number;
  /** How many times bigger it gets before fading. */
  grow?: number; rise?: number; spread?: number; drift?: number;
};
const PUFFS = 110;

/** Soft clouds: gun smoke, blood mist, kicked-up dust and fog drifting between the trees. */
export class Smoke {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private at = new Float32Array(PUFFS * 3);
  private tint = new Float32Array(PUFFS * 3);
  /** Current size and see-through amount, as the graphics chip reads them. */
  private show = new Float32Array(PUFFS * 2);
  private list = Array.from({ length: PUFFS }, () => ({ age: 1, life: 1, size: 0, grow: 1, alpha: 0, vx: 0, vy: 0, vz: 0 }));
  private next = 0;
  private color = new THREE.Color();

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.at, 3));
    geometry.setAttribute("tint", new THREE.BufferAttribute(this.tint, 3));
    geometry.setAttribute("show", new THREE.BufferAttribute(this.show, 2));
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { zoom: { value: 800 } },
      vertexShader: `
        attribute vec3 tint; attribute vec2 show; uniform float zoom; varying vec3 vTint; varying float vShow;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          vTint = tint; vShow = show.y * smoothstep(0.1, 0.9, -p.z);
          gl_PointSize = show.y > 0.0 ? min(500.0, show.x * zoom / max(0.2, -p.z)) : 0.0;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        varying vec3 vTint; varying float vShow;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float wisp = 0.8 + 0.2 * sin(p.x * 5.0 + vTint.r * 40.0) * sin(p.y * 4.0 + 1.0);
          float soft = pow(max(0.0, 1.0 - dot(p, p)), 1.6) * wisp;
          gl_FragColor = vec4(vTint, soft * vShow);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  puff(from: THREE.Vector3, p: Puff) {
    this.color.set(p.color);
    for (let n = 0; n < p.amount; n++) {
      const i = this.next, spread = p.spread ?? 0, drift = p.drift ?? 0.3;
      this.next = (i + 1) % PUFFS;
      const off = () => (Math.random() - 0.5) * spread;
      this.at.set([from.x + off(), from.y + off() * 0.4, from.z + off()], i * 3);
      const shade = 0.85 + Math.random() * 0.3;
      this.tint.set([this.color.r * shade, this.color.g * shade, this.color.b * shade], i * 3);
      Object.assign(this.list[i], {
        age: 0, life: p.life * (0.7 + Math.random() * 0.6), size: p.size * (0.7 + Math.random() * 0.6), grow: p.grow ?? 2, alpha: p.alpha,
        vx: (Math.random() - 0.5) * drift, vy: (p.rise ?? 0.2) * (0.5 + Math.random()), vz: (Math.random() - 0.5) * drift,
      });
    }
  }

  update(seconds: number, zoom: number) {
    this.points.material.uniforms.zoom.value = zoom;
    this.list.forEach((p, i) => {
      if (p.age >= p.life) { this.show[i * 2 + 1] = 0; return; }
      p.age += seconds;
      const t = Math.min(1, p.age / p.life);
      this.at[i * 3] += p.vx * seconds; this.at[i * 3 + 1] += p.vy * seconds; this.at[i * 3 + 2] += p.vz * seconds;
      this.show[i * 2] = p.size * (1 + (p.grow - 1) * Math.sqrt(t));
      this.show[i * 2 + 1] = p.alpha * Math.min(1, t * 8) * (1 - t) ** 1.3;
    });
    const { position, tint, show } = this.points.geometry.attributes;
    position.needsUpdate = tint.needsUpdate = show.needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

type Flight = { gravity: number; drag: number; flutter: number; bounce: number; stays: number };

/** Small solid things that fly, tumble and land: leaves and empty bullet cases. */
export class Litter {
  readonly mesh: THREE.InstancedMesh;
  private list: { at: THREE.Vector3; speed: THREE.Vector3; turn: THREE.Euler; spin: number; left: number; size: number }[];
  private next = 0;
  private place = new THREE.Object3D();

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, private count: number, private floor: number, private how: Flight, colours: string[] = []) {
    this.mesh = new THREE.InstancedMesh(shape, material, count);
    this.mesh.frustumCulled = false;
    this.list = Array.from({ length: count }, () => ({ at: new THREE.Vector3(0, -99, 0), speed: new THREE.Vector3(), turn: new THREE.Euler(), spin: 0, left: 0, size: 1 }));
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) this.mesh.setColorAt(i, c.set(colours[i % colours.length] ?? "#ffffff"));
  }

  toss(from: THREE.Vector3, amount: number, force: number, spread = 0, push?: THREE.Vector3) {
    for (let n = 0; n < amount; n++) {
      const p = this.list[this.next];
      this.next = (this.next + 1) % this.count;
      const r = () => Math.random() - 0.5;
      p.at.set(from.x + r() * spread, from.y + Math.random() * spread * 0.5, from.z + r() * spread);
      p.speed.set(r() * force, (0.3 + Math.random() * 0.7) * force, r() * force);
      if (push) p.speed.add(push);
      p.turn.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.spin = 3 + Math.random() * 9;
      p.left = this.how.stays * (0.6 + Math.random() * 0.8);
      p.size = 0.7 + Math.random() * 0.7;
    }
  }

  update(seconds: number) {
    const { gravity, drag, flutter, bounce } = this.how;
    this.list.forEach((p, i) => {
      if (p.left <= 0) { this.place.position.set(0, -99, 0); this.place.scale.setScalar(0); }
      else {
        const landed = p.at.y <= this.floor + 0.012;
        if (landed && p.speed.y < 0) {
          p.at.y = this.floor + 0.012;
          p.speed.set(p.speed.x * 0.4, p.speed.y < -0.6 ? -p.speed.y * bounce : 0, p.speed.z * 0.4);
          if (p.speed.y === 0) { p.turn.x = -Math.PI / 2; p.turn.y = 0; p.spin = 0; }
        }
        if (!landed || p.speed.y > 0) {
          p.speed.y -= gravity * seconds;
          p.speed.multiplyScalar(Math.max(0, 1 - drag * seconds));
          p.speed.x += Math.sin(p.turn.z + p.left * 4) * flutter * seconds;
          p.at.addScaledVector(p.speed, seconds);
          p.turn.x += p.spin * seconds; p.turn.z += p.spin * 0.6 * seconds;
        } else p.left -= seconds;
        this.place.position.copy(p.at);
        this.place.rotation.copy(p.turn);
        this.place.scale.setScalar(p.size * Math.min(1, p.left * 2));
      }
      this.place.updateMatrix();
      this.mesh.setMatrixAt(i, this.place.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/** A flat leaf with a pointed tip, about 7 cm long. */
export function leafShape() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.035);
  s.quadraticCurveTo(0.028, -0.012, 0.016, 0.014);
  s.lineTo(0, 0.04);
  s.lineTo(-0.016, 0.014);
  s.quadraticCurveTo(-0.028, -0.012, 0, -0.035);
  return new THREE.ShapeGeometry(s, 3);
}
