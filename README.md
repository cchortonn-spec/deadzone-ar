# Deadzone AR

A zombie shooter for your phone's browser. It works best in the woods: the game finds real trees in your camera picture, and zombies burst out from behind them. Turn fast, then tap Fire.

The game moves up a level every 20 seconds. Zombies get faster, arrive more often and come from further round you. Each new level gives you 30 more bullets and a little health. Kill a zombie within 1.2 seconds of it showing itself for a bonus.

## Run it on your computer

You need [Node.js](https://nodejs.org) installed (choose the LTS version). Open a terminal in this folder, then:

1. `npm install` downloads the parts the game needs. You only do this once.
2. `npm run dev` starts the game. Open http://localhost:3000 in Chrome.

Press **Play without camera** and drag the screen to look around. To stop the game, press Ctrl+C in the terminal.

## Play it on a phone

Phones only allow the camera and motion sensors on a secure web address (one starting with `https://`), so the game has to be published before you can test those.

- It is built for Chrome on both Android and iPhone.
- It follows which way you turn the phone, but not your steps. Stand still and turn, because walking makes the trees and zombies drift apart.
- It looks for tall, upright shapes, so it can also pick out posts and door frames. Where it finds none, zombies climb out of the ground instead.
- Daylight works best. In the dark the camera can't see the trees. **Play without camera** has its own night woods.
- The camera picture is studied on your phone and never sent anywhere.
- If you hear nothing on an iPhone, check that silent mode is off.

## Where to change things

| I want to change | Open this file |
| --- | --- |
| Colours, text sizes and screen styles | `app/globals.css` |
| Damage, ammo, scoring, clothing colours, and how hard each level is | `game/config.ts` |
| Words on the menus | `game/Menu.tsx` |
| The display while playing | `game/Hud.tsx` |
| Sounds | `game/sound.ts` (the zombie voices are in `public/sounds`) |
| How real trees are found, and how the light is matched | `game/trunks.ts` and `game/scout.ts` |
| The night woods and the lighting | `game/Scenery.tsx` |
| Smoke, blood, leaves and bullet cases | `game/effects.ts` |
| How zombies walk, run, attack and fall | `game/zombie.ts` |
| Spawning, hits, levels and the pistol's movement | `game/World.tsx` |
| The zombie's shape and skin | `art/build_zombie.py` (needs Blender; run `blender -b -P art/build_zombie.py`) |
| The pistol's shape | `art/build_pistol.py` (needs Blender; run `blender -b -P art/build_pistol.py`) |

Buttons come from ShadCN and live in `components/ui`. The zombie voices are free recordings; `public/sounds/CREDITS.txt` says who made them. The bark and leaf pictures are free too (`public/textures/CREDITS.txt`).
