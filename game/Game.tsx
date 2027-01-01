import { Canvas } from "@react-three/fiber";
import { useCallback, useEffect, useRef, useState } from "react";
import { LEVEL, PISTOL } from "./config";
import { Claws, Hud } from "./Hud";
import { Menu } from "./Menu";
import { loadModels } from "./models";
import { feelStep, look, requestMotion, resetWalk, walk } from "./sensors";
import { fetchVoices, pauseSound, setMuted, sound, unlockSound } from "./sound";
import { MenuScene, World, type WorldHandle } from "./World";

type Phase = "menu" | "play" | "paused" | "over";
const fresh = { health: 100, ammo: PISTOL.magazine, reserve: PISTOL.reserve, score: 0, kills: 0, headshots: 0, level: 1, shots: 0, hits: 0, quickest: 0 };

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
  const [trees, setTrees] = useState(0);
  const [walked, setWalked] = useState(0);
  const [threat, setThreat] = useState("");
  const [notice, setNotice] = useState("");
  const [best, setBest] = useState(() => Number(store.get("deadzone-best")) || 0);
  const [newBest, setNewBest] = useState(false);
  const [quiet, setQuiet] = useState(() => store.get("deadzone-muted") === "1");
  const video = useRef<HTMLVideoElement>(null);
  const world = useRef<WorldHandle>(null);
  const stage = useRef<HTMLDivElement>(null);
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
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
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
    resetWalk();
    const motion = await requestMotion().catch(() => false);
    const messages = [];
    if (useCamera && !(await startCamera())) messages.push("Camera unavailable, so you are playing without it. To see your surroundings, allow camera access in your browser.");
    if (!motion) messages.push("Motion access is off. Drag the screen to look around.");
    setNotice(messages.join(" "));
    setHud(fresh); setReloading(false); setThreat(""); setReward(null); setMarker(""); setHurt(0); setTrees(0); setWalked(0);
    setRun((r) => r + 1); setStarting(false); setPhase("play");
  }

  async function resume() {
    unlockSound();
    const track = (video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    // Phones can switch the camera off while the browser is in the background.
    if (cameraOn && track?.readyState !== "live") await startCamera();
    else if (cameraOn) await video.current?.play().catch(() => {});
    // Steps taken while paused do not count.
    walk.owed = 0;
    setPhase("play");
  }

  useEffect(() => {
    const orient = (e: DeviceOrientationEvent) => { if (e.alpha !== null) look.orientation = e; };
    const hide = () => { if (document.hidden) setPhase((p) => (p === "play" ? "paused" : p)); };
    window.addEventListener("deviceorientation", orient);
    window.addEventListener("devicemotion", feelStep);
    document.addEventListener("visibilitychange", hide);
    return () => { window.removeEventListener("deviceorientation", orient); window.removeEventListener("devicemotion", feelStep); document.removeEventListener("visibilitychange", hide); stopCamera(); };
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

  /** Jolts the camera picture and the zombies together. */
  const shake = useCallback((pixels: number, ms: number) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = () => (Math.random() - 0.5) * 2 * pixels;
    const jolt = Array.from({ length: 5 }, (_, i) => ({ transform: `translate(${r() * (1 - i / 5)}px, ${r() * (1 - i / 5)}px) scale(${1 + pixels / 180})` }));
    stage.current?.animate([...jolt, { transform: "none" }], { duration: ms, easing: "ease-out" });
  }, []);

  const reload = () => { if (!reloading && hud.ammo < PISTOL.magazine && hud.reserve > 0) setReloading(true); };

  function fire() {
    const now = performance.now();
    if (phase !== "play" || reloading || now - lastShot.current < PISTOL.fireMs) return;
    lastShot.current = now;
    if (hud.ammo === 0) { sound.empty(); return reload(); }
    const shot = world.current?.shoot();
    sound.shot();
    navigator.vibrate?.(30);
    shake(2.5, 110);
    setHud((h) => ({
      ...h, ammo: h.ammo - 1, score: h.score + (shot?.points ?? 0),
      kills: h.kills + (shot?.killed ? 1 : 0), headshots: h.headshots + (shot?.head ? 1 : 0),
      shots: h.shots + 1, hits: h.hits + (shot?.hit ? 1 : 0),
      quickest: shot?.quick ? Math.min(h.quickest || Infinity, shot.quick) : h.quickest,
    }));
    if (shot?.hit) { sound.hit(shot.head); setMarker(shot.head ? "head" : "hit"); }
    if (shot?.killed) setReward({ id: now, text: `${shot.quick ? `${shot.quick.toFixed(2)}s ` : ""}${shot.head ? "Headshot " : shot.quick ? "Quick kill " : ""}+${shot.points}` });
  }

  const damage = useCallback((n: number) => {
    navigator.vibrate?.(150);
    sound.hurt();
    shake(13, 380);
    setHud((h) => ({ ...h, health: Math.max(0, h.health - n) }));
    setHurt((h) => h + 1);
  }, [shake]);

  const levelUp = useCallback((level: number) => {
    setHud((h) => ({ ...h, level, reserve: h.reserve + LEVEL.ammo, health: h.health > 0 ? Math.min(100, h.health + LEVEL.health) : 0 }));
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
      <div ref={stage} className="stage">
        <video ref={video} playsInline muted className="camera-picture" />
        {playing && (
          <Canvas key={`run-${run}`} className="!absolute inset-0" camera={{ fov: 65, near: 0.03, position: [0, 0, 0] }} gl={{ alpha: true }} dpr={[1, 1.5]} frameloop={phase === "play" ? "always" : "demand"}>
            <World ref={world} video={video} active={phase === "play"} night={!cameraOn} reloading={reloading} empty={hud.ammo === 0} onDamage={damage} onThreat={setThreat} onLevel={levelUp} onTrees={setTrees} onWalked={setWalked} />
          </Canvas>
        )}
      </div>
      {playing && <div className="vignette" />}
      {!playing && models === "ready" && (
        <Canvas key="menu" className="!absolute inset-0" camera={{ fov: 65, near: 0.03, position: [0, 0, 0] }} dpr={[1, 1.5]}>
          <MenuScene />
        </Canvas>
      )}
      {phase === "play" && hurt > 0 && <div key={`hurt-${hurt}`} className="hurt-flash" />}
      {phase === "play" && hurt > 0 && <Claws key={`claws-${hurt}`} flip={hurt % 2 === 0} />}
      {low && <div className="low-health" />}
      <div className="safe-area pointer-events-none absolute inset-0">
        {phase === "play" ? (
          <Hud {...hud} reloading={reloading} threat={threat} marker={marker} reward={reward} notice={notice}
            trees={cameraOn ? trees : null} walked={walked}
            onFire={fire} onReload={reload} onPause={() => setPhase("paused")} />
        ) : (
          <Menu {...hud} walked={walked} phase={phase} models={models} starting={starting} best={best} newBest={newBest} muted={quiet}
            onStart={start} onResume={resume} onQuit={() => { stopCamera(); setPhase("menu"); }} onRetry={load}
            onMute={() => { store.set("deadzone-muted", quiet ? "0" : "1"); setQuiet(!quiet); }} />
        )}
      </div>
    </main>
  );
}
