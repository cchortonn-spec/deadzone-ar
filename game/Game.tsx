import { Canvas } from "@react-three/fiber";
import { useCallback, useEffect, useRef, useState } from "react";
import { PISTOL } from "./config";
import { look, requestMotion } from "./sensors";
import { World, type WorldHandle } from "./World";

type Phase = "menu" | "play" | "paused" | "over";
const fresh = { health: 100, ammo: PISTOL.magazine, reserve: PISTOL.reserve, score: 0, kills: 0 };
const btn = "pointer-events-auto rounded-md border border-white/30 bg-black/60 px-5 py-3 font-bold";

export default function Game() {
  const [phase, setPhase] = useState<Phase>("menu");
  const [hud, setHud] = useState(fresh);
  const [run, setRun] = useState(0);
  const [reloading, setReloading] = useState(false);
  const [marker, setMarker] = useState(false);
  const [hurt, setHurt] = useState(false);
  const [threat, setThreat] = useState("");
  const [notice, setNotice] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const world = useRef<WorldHandle>(null);
  const lastShot = useRef(0);

  const stopCamera = useCallback(() => {
    const v = video.current;
    (v?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
    if (v) v.srcObject = null;
  }, []);

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (video.current) { video.current.srcObject = stream; await video.current.play(); }
    } catch {
      setNotice("Camera unavailable. Playing without it. Allow camera access in your browser to see your surroundings.");
    }
  }

  async function start(useCamera: boolean) {
    setNotice("");
    look.orientation = null;
    if (useCamera) {
      const motion = await requestMotion().catch(() => false);
      if (!motion) setNotice("Motion access denied. Drag the screen to look around.");
      await startCamera();
    }
    setHud(fresh); setReloading(false); setThreat(""); setRun((r) => r + 1); setPhase("play");
  }

  useEffect(() => {
    const orient = (e: DeviceOrientationEvent) => { if (e.alpha !== null) look.orientation = e; };
    const hide = () => { if (document.hidden) setPhase((p) => (p === "play" ? "paused" : p)); };
    window.addEventListener("deviceorientation", orient);
    document.addEventListener("visibilitychange", hide);
    return () => { window.removeEventListener("deviceorientation", orient); document.removeEventListener("visibilitychange", hide); stopCamera(); };
  }, [stopCamera]);

  useEffect(() => { if (phase === "play" && hud.health <= 0) { setPhase("over"); stopCamera(); } }, [phase, hud.health, stopCamera]);

  useEffect(() => {
    if (!reloading || phase !== "play") return;
    const t = setTimeout(() => {
      setHud((h) => { const n = Math.min(PISTOL.magazine - h.ammo, h.reserve); return { ...h, ammo: h.ammo + n, reserve: h.reserve - n }; });
      setReloading(false);
    }, PISTOL.reloadMs);
    return () => clearTimeout(t);
  }, [reloading, phase]);

  const reload = () => { if (hud.ammo < PISTOL.magazine && hud.reserve > 0) setReloading(true); };

  function fire() {
    const now = performance.now();
    if (phase !== "play" || reloading || now - lastShot.current < PISTOL.fireMs) return;
    if (hud.ammo === 0) return reload();
    lastShot.current = now;
    const shot = world.current?.shoot();
    navigator.vibrate?.(30);
    setHud((h) => ({ ...h, ammo: h.ammo - 1, score: h.score + (shot?.points ?? 0), kills: h.kills + (shot?.killed ? 1 : 0) }));
    if (shot?.hit) { setMarker(true); setTimeout(() => setMarker(false), 120); }
  }

  const damage = useCallback((n: number) => {
    navigator.vibrate?.(150);
    setHud((h) => ({ ...h, health: Math.max(0, h.health - n) }));
    setHurt(true); setTimeout(() => setHurt(false), 250);
  }, []);

  return (
    <main className="fixed inset-0"
      onPointerMove={(e) => { if (e.buttons && !look.orientation) { look.yaw += e.movementX * 0.005; look.pitch = Math.max(-1, Math.min(1, look.pitch + e.movementY * 0.005)); } }}>
      <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
      {(phase === "play" || phase === "paused") && (
        <Canvas key={run} className="!absolute inset-0" camera={{ fov: 65 }} gl={{ alpha: true }} dpr={[1, 1.5]} frameloop={phase === "play" ? "always" : "never"}>
          <World ref={world} onDamage={damage} onThreat={setThreat} />
        </Canvas>
      )}
      {hurt && <div className="pointer-events-none absolute inset-0 bg-red-700/40" />}
      <div className="pointer-events-none absolute inset-0" style={{ padding: "max(12px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))" }}>
        {phase === "play" && (
          <div className="relative h-full">
            <div className="flex items-start justify-between gap-3 text-xl font-bold drop-shadow">
              <div>Health {hud.health}<div className="h-2 w-32 bg-black/60"><div className="h-full bg-red-500" style={{ width: `${hud.health}%` }} /></div></div>
              <div>Score {hud.score}, kills {hud.kills}</div>
              <button className={btn} onClick={() => setPhase("paused")}>Pause</button>
            </div>
            <div className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-4xl ${marker ? "text-red-500" : "text-white"}`}>{marker ? "✕" : "+"}</div>
            {threat && <div className={`absolute top-1/2 text-2xl font-bold text-red-400 ${threat === "left" ? "left-0" : "right-0"}`}>{threat === "left" ? "◀ turn left" : "turn right ▶"}</div>}
            <div className="absolute bottom-0 left-1/2 h-28 w-12 -translate-x-1/4 rounded-t-lg border-x-4 border-t-4 border-zinc-500 bg-zinc-800 transition-transform" style={{ transform: marker ? "translate(-25%,8px)" : reloading ? "translate(-25%,60px)" : undefined }} />
            <div className="absolute bottom-0 left-0 flex items-end gap-3">
              <button className={btn} onClick={reload}>{reloading ? "Reloading" : "Reload"}</button>
              <span className="text-3xl font-bold">{hud.ammo} / {hud.reserve}</span>
            </div>
            <button className="pointer-events-auto absolute bottom-2 right-0 h-28 w-28 rounded-full border-4 border-red-300 bg-red-700/80 text-2xl font-black" onPointerDown={fire}>FIRE</button>
          </div>
        )}
        {phase !== "play" && (
          <div className="pointer-events-auto flex h-full flex-col items-center justify-center gap-4 bg-black/70 text-center">
            <h1 className="text-5xl font-black">{phase === "over" ? "You were overrun" : phase === "paused" ? "Paused" : "Deadzone AR"}</h1>
            {phase === "over" && <p>Score {hud.score}. Zombies killed: {hud.kills}.</p>}
            {phase === "paused" ? (
              <button className={btn} onClick={() => setPhase("play")}>Resume</button>
            ) : (
              <>
                <button className={btn} onClick={() => start(true)}>{phase === "over" ? "Play again" : "Play"}</button>
                <button className={btn} onClick={() => start(false)}>Test without camera</button>
              </>
            )}
          </div>
        )}
        {notice && phase === "play" && <p className="absolute inset-x-0 top-24 text-center text-sm">{notice}</p>}
      </div>
    </main>
  );
}
