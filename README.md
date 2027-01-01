# Deadzone AR (Stage 1)
`npm install && npm run dev`. Camera and motion need HTTPS on a phone, so test on the Vercel URL.

## Architecture
- `game/config.ts` tuning values
- `game/sensors.ts` motion permission and camera orientation
- `game/World.tsx` spawning, enemy movement, raycast hits
- `game/Game.tsx` camera feed, weapon state, HUD, screens

## Limits
- No WebXR yet (Stage 4). iPhone Safari has none, so tracking is rotation only: no anchoring or occlusion.
- Zombies and pistol are placeholder shapes, and there is no audio yet (Stage 2).

## Deploy
    git init -b main && git add -A && git commit -m "Stage 1: playable prototype"
    gh repo create deadzone-ar --private --source=. --push
    npx vercel link && npx vercel git connect && npx vercel --prod
Pushes to main then deploy to production; other branches get previews.
