/** Gun, footstep and body sounds are generated here. Zombie voices are recordings of real people. */
let ctx: AudioContext | null = null;
let out: GainNode;
let echo: ConvolverNode;
let noise: AudioBuffer;
let muted = false;

/** Where each voice sits inside public/sounds/zombies.mp3: start and length in seconds. */
const VOICES = {
  moan: [[0.15, 2.8], [3.1, 2.65], [5.9, 2.35], [8.4, 0.9], [9.45, 4.04], [13.64, 1.438], [15.228, 1.583], [16.961, 1.104], [18.215, 1.083]],
  gurgle: [[19.448, 3.5], [23.098, 3.846], [27.095, 3.95], [31.195, 2.95]],
  snarl: [[34.295, 1.26], [35.705, 0.93], [36.785, 1.16], [38.095, 1.39], [39.635, 1.5], [41.285, 1.28], [42.715, 1.337], [44.201, 1.86]],
  pain: [[46.211, 0.385], [46.746, 0.47], [47.366, 0.522], [48.038, 0.5], [48.688, 0.5], [49.338, 0.563]],
  death: [[50.051, 0.644], [50.845, 0.627], [51.622, 0.772], [52.544, 1.04], [53.734, 0.792]],
};
export type Mood = keyof typeof VOICES;

/** Loudness readings per second, used to open each zombie's mouth in time with its voice. */
const READINGS = 40;
let file: Promise<ArrayBuffer> | null = null;
let recording: AudioBuffer | null = null;
let loudness = new Float32Array(0);

/** Downloads the voices. If that fails the game still works, and the next start tries again. */
export function fetchVoices() {
  file ??= fetch("/sounds/zombies.mp3").then((r) => {
    if (!r.ok) throw new Error("Voices did not load");
    return r.arrayBuffer();
  });
  file.catch(() => { file = null; });
  return file;
}

async function prepareVoices() {
  if (recording || !ctx) return;
  // Decoding empties the data it is given, so hand it a copy.
  const buffer = await ctx.decodeAudioData((await fetchVoices()).slice(0));
  const samples = buffer.getChannelData(0), step = Math.floor(buffer.sampleRate / READINGS);
  loudness = Float32Array.from({ length: Math.ceil(samples.length / step) }, (_, i) => {
    let sum = 0;
    for (let n = i * step; n < Math.min(samples.length, (i + 1) * step); n += 8) sum += samples[n] ** 2;
    return Math.min(1, Math.sqrt(sum / (step / 8)) * 5);
  });
  recording = buffer;
}

/** A short burst of fading noise, which makes sounds echo slightly like they are in a room. */
function roomEcho(c: AudioContext) {
  const buffer = c.createBuffer(2, c.sampleRate * 0.8, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last += (Math.random() * 2 - 1 - last) * 0.35;
      data[i] = last * (1 - i / data.length) ** 4;
    }
  }
  return buffer;
}

/** Phones only allow sound after a tap, so call this directly from a button press. */
export function unlockSound() {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      const limiter = ctx.createDynamicsCompressor();
      limiter.connect(ctx.destination);
      out = ctx.createGain();
      out.gain.value = muted ? 0 : 0.9;
      out.connect(limiter);
      echo = ctx.createConvolver();
      echo.buffer = roomEcho(ctx);
      const wet = ctx.createGain();
      wet.gain.value = 0.3;
      echo.connect(wet).connect(out);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    void ctx.resume().catch(() => {});
    wind();
    void prepareVoices().catch(() => {});
  } catch {
    ctx = null;
  }
}

export function pauseSound() {
  void ctx?.suspend().catch(() => {});
}

export function setMuted(value: boolean) {
  muted = value;
  if (ctx) out.gain.setTargetAtTime(value ? 0 : 0.9, ctx.currentTime, 0.02);
}

let blowing = false;

/** A quiet wind that slowly rises and falls for as long as the game is open. */
function wind() {
  if (!ctx || blowing) return;
  blowing = true;
  for (const [pitch, volume, rate] of [[320, 0.1, 0.07], [900, 0.025, 0.113]]) {
    const source = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
    const filter = new BiquadFilterNode(ctx, { type: "bandpass", frequency: pitch, Q: 0.7 });
    const gain = new GainNode(ctx, { gain: volume });
    const swell = new OscillatorNode(ctx, { frequency: rate });
    swell.connect(new GainNode(ctx, { gain: volume * 0.7 })).connect(gain.gain);
    swell.connect(new GainNode(ctx, { gain: pitch * 0.35 })).connect(filter.frequency);
    source.connect(filter).connect(gain).connect(out);
    source.start(0, rate * 10);
    swell.start();
  }
}

type Shape = { at?: number; length: number; volume: number; attack?: number; into?: AudioNode };

function envelope({ at = 0, length, volume, attack = 0.002, into = out }: Shape) {
  const start = ctx!.currentTime + at;
  const gain = ctx!.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  gain.connect(into);
  return { start, gain, stop: start + length + 0.05 };
}

function hiss(shape: Shape, type: BiquadFilterType, from: number, to = from, q = 0.8) {
  const { start, gain, stop } = envelope(shape);
  const source = ctx!.createBufferSource();
  source.buffer = noise;
  const filter = ctx!.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + shape.length);
  source.connect(filter).connect(gain);
  source.start(start, Math.random());
  source.stop(stop);
}

function tone(shape: Shape, type: OscillatorType, from: number, to: number) {
  const { start, gain, stop } = envelope(shape);
  const source = ctx!.createOscillator();
  source.type = type;
  source.frequency.setValueAtTime(from, start);
  source.frequency.exponentialRampToValueAtTime(to, start + shape.length);
  source.connect(gain);
  source.start(start);
  source.stop(stop);
}

const click = (at: number, pitch: number, volume = 0.35) => {
  hiss({ at, length: 0.05, volume }, "bandpass", pitch, pitch * 0.7, 3);
  tone({ at, length: 0.03, volume: volume * 0.4 }, "square", pitch * 0.5, pitch * 0.25);
};

/** Turns your ears with the phone, so a zombie behind you sounds like it is behind you. */
/** Turns the player's ears to face (x, z), at the spot they have walked to. */
export function faceEars(x: number, z: number, me: { x: number; z: number }) {
  if (!ctx) return;
  const ears = ctx.listener;
  ear.x = me.x; ear.z = me.z;
  if (ears.positionX) { ears.positionX.value = me.x; ears.positionZ.value = me.z; }
  else ears.setPosition(me.x, 0, me.z);
  if (ears.forwardX) { ears.forwardX.value = x; ears.forwardY.value = 0; ears.forwardZ.value = z; }
  else ears.setOrientation(x, 0, z, 0, 1, 0);
}

const ear = { x: 0, z: 0 };

/** A spot in the world for a sound to come from. Further away is quieter and more muffled. */
function place(x: number, z: number) {
  const panner = new PannerNode(ctx!, { panningModel: "HRTF", distanceModel: "inverse", refDistance: 1.8, rolloffFactor: 0.9 });
  const air = ctx!.createBiquadFilter();
  air.type = "lowpass";
  air.connect(panner);
  panner.connect(out);
  panner.connect(echo);
  const move = (mx: number, mz: number) => {
    panner.positionX.value = mx;
    panner.positionZ.value = mz;
    air.frequency.value = 1100 + 13000 * Math.exp(-Math.hypot(mx - ear.x, mz - ear.z) / 4);
  };
  move(x, z);
  return { input: air as AudioNode, move, remove: () => panner.disconnect() };
}

/** For short sounds that finish before the zombie has moved. */
function spot(x: number, z: number, seconds: number) {
  const { input, remove } = place(x, z);
  setTimeout(remove, seconds * 1000 + 1200);
  return input;
}

export type Voice = {
  move: (x: number, z: number) => void;
  /** How loud it is right now, 0 to 1. */
  level: () => number;
  playing: () => boolean;
  stop: () => void;
};

const MAX_VOICES = 6;
let talking = 0;
const lastPick: Partial<Record<Mood, number>> = {};

/** Plays a random recording from the zombie's position. Returns null when sound is not ready or too many are talking. */
export function speak(mood: Mood, x: number, z: number, pitch: number, volume = 1): Voice | null {
  const urgent = mood === "death" || mood === "pain";
  if (!ctx || !recording || (talking >= MAX_VOICES && !urgent)) return null;
  const clips = VOICES[mood];
  let pick = Math.floor(Math.random() * clips.length);
  if (pick === lastPick[mood]) pick = (pick + 1) % clips.length;
  lastPick[mood] = pick;
  const [from, length] = clips[pick];
  const rate = pitch * (0.95 + Math.random() * 0.1);

  const source = ctx.createBufferSource();
  source.buffer = recording;
  source.playbackRate.value = rate;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  const at = place(x, z);
  source.connect(gain).connect(at.input);
  const start = ctx.currentTime;
  source.start(start, from, length);
  talking++;
  let on = true;
  source.onended = () => { on = false; talking--; setTimeout(at.remove, 1000); };
  return {
    move: at.move,
    level: () => (on ? loudness[Math.floor((from + (ctx!.currentTime - start) * rate) * READINGS)] ?? 0 : 0),
    playing: () => on,
    stop: () => {
      if (!on) return;
      gain.gain.setTargetAtTime(0, ctx!.currentTime, 0.03);
      source.stop(ctx!.currentTime + 0.15);
    },
  };
}

export const sound = {
  shot() {
    if (!ctx) return;
    hiss({ length: 0.09, volume: 1 }, "highpass", 1400, 500);
    hiss({ length: 0.45, volume: 0.6 }, "lowpass", 2600, 160);
    tone({ length: 0.16, volume: 0.9 }, "triangle", 190, 42);
    hiss({ length: 0.3, volume: 0.9, into: echo }, "lowpass", 1800, 200);
    hiss({ at: 0.22, length: 0.9, volume: 0.12, attack: 0.05 }, "lowpass", 700, 90);
  },
  /** An empty bullet case landing. */
  casing() {
    if (ctx) for (const [at, pitch] of [[0, 4200], [0.09, 5100]]) tone({ at, length: 0.07, volume: 0.05 }, "triangle", pitch, pitch * 0.92);
  },
  /** A bullet hitting a tree. */
  bark(x: number, z: number) {
    if (!ctx) return;
    const into = spot(x, z, 0.3);
    hiss({ length: 0.08, volume: 1, into }, "bandpass", 1500, 500, 1.5);
    tone({ length: 0.09, volume: 0.9, into }, "triangle", 320, 120);
  },
  /** The warning before something bursts out: leaves moving, then a twig snapping. */
  rustle(x: number, z: number, seconds: number) {
    if (!ctx) return;
    const into = spot(x * 0.5, z * 0.5, seconds + 0.5);
    for (let at = 0; at < seconds; at += 0.09 + Math.random() * 0.12) {
      hiss({ at, length: 0.1 + Math.random() * 0.12, volume: 0.3 + Math.random() * 0.45, attack: 0.02, into }, "bandpass", 3200 + Math.random() * 2600, 2200, 0.8);
    }
    const snap = seconds * 0.55;
    hiss({ at: snap, length: 0.035, volume: 1, into }, "bandpass", 2300, 1100, 2.5);
    tone({ at: snap, length: 0.03, volume: 0.6, into }, "square", 900, 300);
  },
  empty() {
    if (ctx) click(0, 2600, 0.3);
  },
  reload(totalMs: number) {
    if (!ctx) return;
    const s = totalMs / 1000;
    click(s * 0.14, 1500);
    click(s * 0.62, 1100, 0.5);
    click(s * 0.8, 2100, 0.4);
    click(s * 0.9, 1400, 0.55);
  },
  hit(head: boolean) {
    if (!ctx) return;
    hiss({ length: 0.14, volume: 0.55 }, "lowpass", head ? 2400 : 1100, 180);
    if (head) {
      hiss({ length: 0.07, volume: 0.5 }, "bandpass", 1900, 700, 2);
      tone({ length: 0.12, volume: 0.35 }, "sine", 620, 160);
    }
  },
  step(x: number, z: number, running: boolean, dragging: boolean) {
    if (!ctx) return;
    const into = spot(x, z, 0.4);
    const volume = running ? 0.75 : 0.4;
    hiss({ length: 0.09, volume, into }, "lowpass", 420, 110);
    tone({ length: 0.07, volume: volume * 0.7, into }, "sine", 95, 48);
    hiss({ length: 0.11, volume: running ? 0.4 : 0.18, attack: 0.015, into }, "highpass", 3400, 2400);
    if (dragging) hiss({ at: 0.06, length: 0.3, volume: 0.16, attack: 0.1, into }, "bandpass", 1300, 800, 1.2);
  },
  thud(x: number, z: number) {
    if (!ctx) return;
    const into = spot(x, z, 0.5);
    tone({ length: 0.2, volume: 1, into }, "sine", 110, 38);
    hiss({ length: 0.22, volume: 0.9, into }, "lowpass", 700, 90);
    hiss({ at: 0.11, length: 0.14, volume: 0.35, into }, "lowpass", 500, 120);
  },
  dig(x: number, z: number) {
    if (!ctx) return;
    const into = spot(x, z, 1.4);
    for (const at of [0, 0.35, 0.62, 1.05]) hiss({ at, length: 0.32, volume: 0.35, attack: 0.05, into }, "bandpass", 900, 350, 0.7);
  },
  level() {
    if (!ctx) return;
    for (const [at, pitch] of [[0, 58], [0.5, 46]]) {
      tone({ at, length: 1.3, volume: 0.5, attack: 0.03, into: echo }, "sawtooth", pitch, pitch * 0.94);
      tone({ at, length: 1.1, volume: 0.5 }, "sine", pitch, pitch * 0.9);
    }
  },
  hurt() {
    if (!ctx) return;
    tone({ length: 0.22, volume: 0.8 }, "sine", 130, 45);
    hiss({ length: 0.18, volume: 0.45 }, "lowpass", 900, 200);
  },
  heartbeat() {
    if (!ctx) return;
    tone({ length: 0.13, volume: 0.6 }, "sine", 72, 42);
    tone({ at: 0.19, length: 0.12, volume: 0.4 }, "sine", 64, 40);
  },
  over() {
    if (!ctx) return;
    tone({ length: 2.2, volume: 0.55 }, "sawtooth", 82, 31);
    hiss({ length: 1.8, volume: 0.35 }, "lowpass", 500, 70);
  },
};
