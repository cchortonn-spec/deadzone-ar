# Deadzone AR

A zombie shooter for your phone's browser. Zombies appear around you, on top of your camera picture. Turn around to find them, then tap Fire.

The game moves up a level every 25 seconds. Zombies arrive more often and walk faster, and from level 2 some of them run. Each new level gives you 30 more bullets.

## Run it on your computer

You need [Node.js](https://nodejs.org) installed (choose the LTS version). Open a terminal in this folder, then:

1. `npm install` downloads the parts the game needs. You only do this once.
2. `npm run dev` starts the game. Open http://localhost:3000 in Chrome.

Press **Play without camera** and drag the screen to look around. To stop the game, press Ctrl+C in the terminal.

## Play it on a phone

Phones only allow the camera and motion sensors on a secure web address (one starting with `https://`), so the game has to be published before you can test those.

- It is built for Chrome on both Android and iPhone.
- It follows which way you turn the phone, but not your steps. Zombies can't be fixed to a real spot in the room or hide behind furniture.
- If you hear nothing on an iPhone, check that silent mode is off.

## Where to change things

| I want to change | Open this file |
| --- | --- |
| Colours, text sizes and screen styles | `app/globals.css` |
| Damage, ammo, scoring, clothing colours, and how hard each level is | `game/config.ts` |
| Words on the menus | `game/Menu.tsx` |
| The display while playing | `game/Hud.tsx` |
| Sounds | `game/sound.ts` (the zombie voices are in `public/sounds`) |
| How zombies walk, run, attack and fall | `game/zombie.ts` |
| Spawning, hits, levels and the pistol's movement | `game/World.tsx` |
| The zombie's shape and skin | `art/build_zombie.py` (needs Blender; run `blender -b -P art/build_zombie.py`) |
| The pistol's shape | `art/build_pistol.py` (needs Blender; run `blender -b -P art/build_pistol.py`) |

Buttons come from ShadCN and live in `components/ui`. The zombie voices are free recordings; `public/sounds/CREDITS.txt` says who made them.
