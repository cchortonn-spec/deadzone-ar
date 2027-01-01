/** Every sound is generated here, so there are no audio files to download. */
let ctx: AudioContext | null = null;
let out: GainNode;
let noise: AudioBuffer;
let muted = false;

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
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    void ctx.resume().catch(() => {});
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

type Shape = { at?: number; length: number; volume: number; attack?: number; pan?: number };

function envelope({ at = 0, length, volume, attack = 0.002, pan = 0 }: Shape) {
  const start = ctx!.currentTime + at;
  const gain = ctx!.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  const side = ctx!.createStereoPanner();
  side.pan.value = pan;
  gain.connect(side).connect(out);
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

export const sound = {
  shot() {
    if (!ctx) return;
    hiss({ length: 0.09, volume: 1 }, "highpass", 1400, 500);
    hiss({ length: 0.45, volume: 0.6 }, "lowpass", 2600, 160);
    tone({ length: 0.16, volume: 0.9 }, "triangle", 190, 42);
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
  groan(pan: number, closeness: number, dying = false) {
    if (!ctx) return;
    const length = dying ? 1.1 : 1.1 + Math.random() * 0.9;
    const volume = 0.1 + closeness * 0.5;
    const { start, gain, stop } = envelope({ length, volume, attack: dying ? 0.04 : 0.3, pan });
    const pitch = 62 + Math.random() * 38;
    const voice = ctx.createOscillator();
    voice.type = "sawtooth";
    voice.frequency.setValueAtTime(pitch * (dying ? 1.7 : 0.9), start);
    voice.frequency.linearRampToValueAtTime(pitch * (dying ? 1.2 : 1.25), start + length * 0.4);
    voice.frequency.linearRampToValueAtTime(pitch * 0.65, start + length);
    const rasp = ctx.createOscillator();
    rasp.frequency.value = 19 + Math.random() * 12;
    const raspDepth = ctx.createGain();
    raspDepth.gain.value = pitch * 0.28;
    rasp.connect(raspDepth).connect(voice.frequency);
    for (const [frequency, level] of [[420 + Math.random() * 160, 1], [980 + Math.random() * 250, 0.45]]) {
      const throat = ctx.createBiquadFilter();
      throat.type = "bandpass";
      throat.frequency.value = frequency;
      throat.Q.value = 4;
      const amount = ctx.createGain();
      amount.gain.value = level * 2.4;
      voice.connect(throat).connect(amount).connect(gain);
    }
    voice.start(start); voice.stop(stop);
    rasp.start(start); rasp.stop(stop);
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
