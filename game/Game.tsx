import { Canvas } from "@react-three/fiber";
import { useCallback, useEffect, useRef, useState } from "react";
import { LEVEL, levelRules, PISTOL } from "./config";
import { Hud } from "./Hud";
import { Menu } from "./Menu";
import { loadModels } from "./models";
import { look, requestMotion } from "./sensors";
import { fetchVoices, pauseSound, setMuted, sound, unlockSound } from "./sound";
import { MenuScene, World, type WorldHandle } from "./World";

type Phase = "menu" | "play" | "paused" | "over";
const fresh = { health: 100, ammo: PISTOL.magazine, reserve: PISTOL.reserve, score: 0, kills: 0, headshots: 0, level: 1 };

/** Private browsing can block storage, and the game should still run without it. */
const store = {
  get(key: string) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string) { try { localStorage.setItem(key, value); } catch {} },
};

export default function Game() {
  const [phase, setPhase] = useState<Phase>("menu");
  const [models, setModels] = useState<"loading" | "ready" | "failed">("loading");
  const [starting, setStarting] = useState(false);
  const [hud, setHud] = useState(fresh);
  const [run, setRun] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [marker, setMarker] = useState<"" | "hit" | "head">("");
  const [reward, setReward] = useState<{ id: number; text: string } | null>(null);
  const [hurt, setHurt] = useState(0);
  const [threat, setThreat] = useState("");
  const [notice, setNotice] = useState("");
  const [best, setBest] = useState(() => Number(store.get("deadzone-best")) || 0);
  const [newBest, setNewBest] = useState(false);
  const [quiet, setQuiet] = useState(() => store.get("deadzone-muted") === "1");
  const video = useRef<HTMLVideoElement>(null);
  const world = useRef<WorldHandle>(null);
  const lastShot = useRef(0);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  const load = useCallback(() => {
    setModels("loading");
    void fetchVoices().catch(() => {});
    loadModels().then(() => setModels("ready"), () => setModels("failed"));
  }, []);
  useEffect(load, [load]);
  useEffect(() => setMuted(quiet), [quiet]);

  const stopCamera = useCallback(() => {
    const v = video.current;
    (v?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
    if (v) v.srcObject = null;
    setCameraOn(false);
  }, []);

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (!video.current) { stream.getTracks().forEach((t) => t.stop()); return false; }
      video.current.srcObject = stream;
      await video.current.play();
      setCameraOn(true);
      return true;
    } catch {
      stopCamera();
      return false;
    }
  }

  async function start(useCamera: boolean) {
    unlockSound();
    setStarting(true);
    look.orientation = null;
    look.yaw = look.pitch = 0;
    const motion = await requestMotion().catch(() => false);
    const messages = [];
    if (useCamera && !(await startCamera())) messages.push("Camera unavailable, so you are playing without it. To see your surroundings, allow camera access in your browser.");
    if (!motion) messages.push("Motion access is off. Drag the screen to look around.");
    setNotice(messages.join(" "));
    setHud(fresh); setReloading(false); setThreat(""); setReward(null); setMarker(""); setHurt(0);
    setRun((r) => r + 1); setStarting(false); setPhase("play");
  }

  async function resume() {
    unlockSound();
    const track = (video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    // Phones can switch the camera off while the browser is in the background.
    if (cameraOn && track?.readyState !== "live") await startCamera();
    else if (cameraOn) await video.current?.play().catch(() => {});
    setPhase("play");
  }

  useEffect(() => {
    const orient = (e: DeviceOrientationEvent) => { if (e.alpha !== null) look.orientation = e; };
    const hide = () => { if (document.hidden) setPhase((p) => (p === "play" ? "paused" : p)); };
    window.addEventListener("deviceorientation", orient);
    document.addEventListener("visibilitychange", hide);
    return () => { window.removeEventListener("deviceorientation", orient); document.removeEventListener("visibilitychange", hide); stopCamera(); };
  }, [stopCamera]);

  useEffect(() => { if (phase === "paused") pauseSound(); }, [phase]);

  useEffect(() => {
    if (phase !== "play" || hud.health > 0) return;
    setPhase("over"); stopCamera(); sound.over();
    setNewBest(hud.score > best);
    if (hud.score > best) { setBest(hud.score); store.set("deadzone-best", String(hud.score)); }
  }, [phase, hud.health, hud.score, best, stopCamera]);

  useEffect(() => {
    if (!notice || phase !== "play") return;
    const t = setTimeout(() => setNotice(""), 7000);
    return () => clearTimeout(t);
  }, [notice, phase]);

  const low = phase === "play" && hud.health > 0 && hud.health <= 30;
  useEffect(() => {
    if (!low) return;
    sound.heartbeat();
    const t = setInterval(sound.heartbeat, 900);
    return () => clearInterval(t);
  }, [low]);

  useEffect(() => {
    if (!reloading || phase !== "play") return;
    sound.reload(PISTOL.reloadMs);
    const t = setTimeout(() => {
      setHud((h) => { const n = Math.min(PISTOL.magazine - h.ammo, h.reserve); return { ...h, ammo: h.ammo + n, reserve: h.reserve - n }; });
      setReloading(false);
    }, PISTOL.reloadMs);
    return () => clearTimeout(t);
  }, [reloading, phase]);

  useEffect(() => {
    if (!marker) return;
    const t = setTimeout(() => setMarker(""), 150);
    return () => clearTimeout(t);
  }, [marker, hud.ammo]);

  const reload = () => { if (!reloading && hud.ammo < PISTOL.magazine && hud.reserve > 0) setReloading(true); };

  function fire() {
    const now = performance.now();
    if (phase !== "play" || reloading || now - lastShot.current < PISTOL.fireMs) return;
    lastShot.current = now;
    if (hud.ammo === 0) { sound.empty(); return reload(); }
    const shot = world.current?.shoot();
    sound.shot();
    navigator.vibrate?.(30);
    setHud((h) => ({
      ...h, ammo: h.ammo - 1, score: h.score + (shot?.points ?? 0),
      kills: h.kills + (shot?.killed ? 1 : 0), headshots: h.headshots + (shot?.head ? 1 : 0),
    }));
    if (shot?.hit) { sound.hit(shot.head); setMarker(shot.head ? "head" : "hit"); }
    if (shot?.killed) setReward({ id: now, text: shot.head ? `Headshot +${shot.points}` : `+${shot.points}` });
  }

  const damage = useCallback((n: number) => {
    navigator.vibrate?.(150);
    sound.hurt();
    setHud((h) => ({ ...h, health: Math.max(0, h.health - n) }));
    setHurt((h) => h + 1);
  }, []);

  const levelUp = useCallback((level: number) => {
    setHud((h) => ({ ...h, level, reserve: h.reserve + LEVEL.ammo }));
  }, []);

  function moveLook(e: React.PointerEvent) {
    const from = drag.current;
    if (!from || from.id !== e.pointerId || look.orientation) return;
    look.yaw += (e.clientX - from.x) * 0.005;
    look.pitch = Math.max(-1, Math.min(1, look.pitch + (e.clientY - from.y) * 0.005));
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }

  const playing = phase === "play" || phase === "paused";
  return (
    <main className="fixed inset-0"
      onPointerDown={(e) => { drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; }}
      onPointerMove={moveLook}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}>
      <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
      {playing && (
        <Canvas key={`run-${run}`} className="!absolute inset-0" camera={{ fov: 65, near: 0.03, position: [0, 0, 0] }} gl={{ alpha: true }} dpr={[1, 1.5]} frameloop={phase === "play" ? "always" : "demand"}>
          <World ref={world} active={phase === "play"} night={!cameraOn} reloading={reloading} empty={hud.ammo === 0} onDamage={damage} onThreat={setThreat} onLevel={levelUp} />
        </Canvas>
      )}
      {!playing && models === "ready" && (
        <Canvas key="menu" className="!absolute inset-0" camera={{ fov: 65, near: 0.03, position: [0, 0, 0] }} dpr={[1, 1.5]}>
          <MenuScene />
        </Canvas>
      )}
      {phase === "play" && hurt > 0 && <div key={`hurt-${hurt}`} className="hurt-flash" />}
      {low && <div className="low-health" />}
      <div className="safe-area pointer-events-none absolute inset-0">
        {phase === "play" ? (
          <Hud {...hud} reloading={reloading} threat={threat} marker={marker} reward={reward} notice={notice}
            runners={levelRules(hud.level).runnerChance > 0}
            onFire={fire} onReload={reload} onPause={() => setPhase("paused")} />
        ) : (
          <Menu {...hud} phase={phase} models={models} starting={starting} best={best} newBest={newBest} muted={quiet}
            onStart={start} onResume={resume} onQuit={() => { stopCamera(); setPhase("menu"); }} onRetry={load}
            onMute={() => { store.set("deadzone-muted", quiet ? "0" : "1"); setQuiet(!quiet); }} />
        )}
      </div>
    </main>
  );
}
