import { Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  phase: "menu" | "paused" | "over";
  models: "loading" | "ready" | "failed";
  starting: boolean;
  score: number;
  kills: number;
  headshots: number;
  level: number;
  /** Metres walked, or 0 if they stood still. */
  walked: number;
  shots: number;
  hits: number;
  /** Fastest kill in seconds, or 0 if none were quick enough. */
  quickest: number;
  best: number;
  newBest: boolean;
  muted: boolean;
  onStart: (camera: boolean) => void;
  onResume: () => void;
  onQuit: () => void;
  onRetry: () => void;
  onMute: () => void;
};

const big = "h-13 w-full text-xl";

export function Menu(p: Props) {
  const title = { menu: "Deadzone AR", paused: "Paused", over: "You were overrun" }[p.phase];
  const busy = p.models === "loading" || p.starting;
  return (
    <div className="menu" data-phase={p.phase}>
      <div className="menu-panel">
        <h1>{title}</h1>

        {p.phase === "menu" && (
          <p>Walk through the trees. They hide behind them and run straight at you. Listen for rustling and aim for the head.</p>
        )}
        {p.phase === "over" && <p>You made it to level {p.level}{p.walked > 0 && ` and walked ${p.walked} metres`}.</p>}
        {p.phase === "over" && (
          <dl className="results">
            <div><dt>Score</dt><dd>{p.score}</dd></div>
            <div><dt>Kills</dt><dd>{p.kills}</dd></div>
            <div><dt>Headshots</dt><dd>{p.headshots}</dd></div>
            <div><dt>Hit rate</dt><dd>{p.shots ? Math.round((p.hits / p.shots) * 100) : 0}%</dd></div>
            <div><dt>Fastest kill</dt><dd>{p.quickest ? `${p.quickest.toFixed(2)}s` : "–"}</dd></div>
            <div><dt>{p.newBest ? "New best" : "Best"}</dt><dd>{p.best}</dd></div>
          </dl>
        )}
        {p.phase === "paused" && <p>Score {p.score}. The zombies will wait.</p>}

        {p.models === "failed" ? (
          <div className="grid gap-3">
            <p role="alert">The game could not finish loading. Check your connection, then try again.</p>
            <Button className={big} onClick={p.onRetry}>Try again</Button>
          </div>
        ) : p.phase === "paused" ? (
          <div className="grid gap-3">
            <Button className={big} onClick={p.onResume}>Resume</Button>
            <Button variant="secondary" className={big} onClick={p.onQuit}>Quit to menu</Button>
          </div>
        ) : (
          <div className="grid gap-3">
            <Button className={big} disabled={busy} onClick={() => p.onStart(true)}>
              {p.models === "loading" ? "Loading" : p.starting ? "Starting" : p.phase === "over" ? "Play again" : "Play with camera"}
            </Button>
            <Button variant="secondary" className={big} disabled={busy} onClick={() => p.onStart(false)}>Play without camera</Button>
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <p className="text-base text-muted-foreground">
            {p.phase === "menu" && p.best > 0 ? `Best score ${p.best}. ` : ""}
            {p.phase !== "paused" && "Walk, don't run. Look up often, and keep away from roads, water and steep drops."}
          </p>
          <Button variant="ghost" className="h-12 px-3 text-base" aria-pressed={!p.muted} onClick={p.onMute}>
            {p.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}{p.muted ? "Sound off" : "Sound on"}
          </Button>
        </div>
      </div>
    </div>
  );
}
