import { ChevronLeft, ChevronRight, Pause } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  health: number;
  ammo: number;
  reserve: number;
  score: number;
  kills: number;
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
        </div>
        <div className="text-center">
          <div className="hud-number text-4xl">{p.score}</div>
          <div>{p.kills} {p.kills === 1 ? "kill" : "kills"}</div>
        </div>
        <div className="flex w-32 justify-end">
          <Button variant="secondary" className="pointer-events-auto size-12" aria-label="Pause" onClick={p.onPause}><Pause className="size-5" /></Button>
        </div>
      </div>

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
