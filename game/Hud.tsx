import { ChevronLeft, ChevronRight, Pause } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LEVEL } from "./config";

type Props = {
  health: number;
  ammo: number;
  reserve: number;
  score: number;
  kills: number;
  level: number;
  /** How many real trees the camera has found, or null when it is off. */
  trees: number | null;
  /** Metres walked so far. */
  walked: number;
  reloading: boolean;
  threat: string;
  marker: "" | "hit" | "head";
  reward: { id: number; text: string } | null;
  notice: string;
  onFire: () => void;
  onReload: () => void;
  onPause: () => void;
};

export function Hud(p: Props) {
  const out = p.ammo === 0 && p.reserve === 0;
  return (
    <div className="hud relative h-full">
      <div className="flex items-start justify-between gap-3">
        <div className="w-32" role="meter" aria-label="Health" aria-valuenow={p.health} aria-valuemin={0} aria-valuemax={100}>
          <div className="flex items-baseline justify-between"><span>Health</span><span className="hud-number text-2xl">{p.health}</span></div>
          <div className="health-track"><div className="health-fill" data-low={p.health <= 30} style={{ width: `${p.health}%` }} /></div>
          {p.trees !== null && <div className="mt-1 text-base">{p.trees > 0 ? `${p.trees} ${p.trees === 1 ? "tree" : "trees"} found` : "No trees yet"}</div>}
          {p.trees !== null && p.walked > 0 && <div className="text-base">{p.walked} m walked</div>}
        </div>
        <div className="text-center">
          <div className="hud-number text-4xl">{p.score}</div>
          <div>Level {p.level}</div>
        </div>
        <div className="flex w-32 justify-end">
          <Button variant="secondary" className="pointer-events-auto size-12" aria-label="Pause" onClick={p.onPause}><Pause className="size-5" /></Button>
        </div>
      </div>

      {p.level > 1 && (
        <div key={p.level} className="level-up" role="status">
          <div className="level-up-title">Level {p.level}</div>
          <div>{p.level === 2 ? "Watch behind you" : "Faster, and more of them"}. +{LEVEL.ammo} bullets</div>
        </div>
      )}

      {p.notice && <p className="notice absolute inset-x-0 top-20 mx-auto max-w-sm text-center">{p.notice}</p>}

      <div className="crosshair" data-state={p.marker} aria-hidden="true"><i /><i /><i /><i /></div>
      {p.reward && <div key={p.reward.id} className="reward">{p.reward.text}</div>}

      {p.threat && (
        <div className={`threat ${p.threat === "left" ? "left-0" : "right-0"}`}>
          {p.threat === "left" ? <><ChevronLeft />Turn left</> : <>Turn right<ChevronRight /></>}
        </div>
      )}

      <div className="absolute bottom-0 left-0 flex flex-col items-start gap-2">
        <div><span className="hud-number text-5xl" data-low={p.ammo <= 3}>{p.ammo}</span><span className="ml-1 text-xl">/ {p.reserve}</span></div>
        <Button variant="secondary" className="pointer-events-auto h-12 min-w-24 px-4 text-lg" disabled={p.reloading || out} onClick={p.onReload}>
          {p.reloading ? "Reloading" : out ? "No ammo" : "Reload"}
        </Button>
      </div>
      <Button className="pointer-events-auto absolute right-0 bottom-0 size-28 touch-none rounded-full border-3 border-primary-foreground/70 text-3xl font-bold active:not-aria-[haspopup]:translate-y-0 active:scale-95 active:brightness-125" onPointerDown={p.onFire}>Fire</Button>
    </div>
  );
}

/** One ragged scratch as an SVG path: thick in the middle, torn along both edges. */
function scratch(x: number, top: number, length: number, thick: number) {
  const left: string[] = [], right: string[] = [];
  for (let i = 0; i <= 26; i++) {
    const t = i / 26, y = top + t * length, middle = x + Math.sin(t * 2.6) * 9 + Math.sin(t * 9 + x) * 0.5;
    const half = thick * Math.sin(Math.min(1, t * 1.25 + 0.04) * Math.PI) ** 0.7;
    const torn = (n: number) => Math.max(0, half * (0.72 + 0.42 * Math.sin(i * n + x)));
    left.push(`${(middle - torn(5.3)).toFixed(2)} ${y.toFixed(2)}`);
    right.unshift(`${(middle + torn(7.9)).toFixed(2)} ${y.toFixed(2)}`);
  }
  return `M${[...left, ...right].join("L")}Z`;
}
const SCRATCHES = [scratch(18, 14, 62, 1.1), scratch(34, 4, 84, 1.7), scratch(50, 7, 88, 1.5), scratch(66, 18, 60, 0.9)];

/** Scratches across the screen when a zombie lands a blow. */
export function Claws({ flip }: { flip: boolean }) {
  return (
    <svg className="claws" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <g transform={flip ? "matrix(-1 0 0 1 100 0)" : undefined}>{SCRATCHES.map((d) => <path key={d} d={d} />)}</g>
    </svg>
  );
}
