# Pirates of the Caribbean (2003) in the browser

A TypeScript port of the game's Storm Engine that runs on the player's own copy of the game.
No game files are stored here: a local server reads them from the install, read only.

## Setup

1. Install the Windows PC release of **Pirates of the Caribbean (2003)**. You need the installed game folder with its `PROGRAM` and `RESOURCE` directories.
2. Install Node.js 22 or newer with npm. Use a desktop browser with WebGL and S3TC support, such as Chrome, Edge, or Firefox.
3. Clone the repository and install dependencies:

```powershell
git clone https://github.com/Bambi-pa-hal-is/potc-2003-typescript.git
cd potc-2003-typescript
npm ci
```

The server looks in `C:\Program Files (x86)\Bethesda Softworks\Pirates of the Caribbean` by default. If your game is installed elsewhere, set the path in the PowerShell session before starting the server.

```powershell
$env:POTC_GAME_DIR = 'D:\Games\Pirates of the Caribbean'
```

Run `npm run dev` and open [the local game](http://127.0.0.1:5180/). On Windows, `Play.cmd` can start the server and open the browser after dependencies are installed.

For in-game movies, install FFmpeg and put `ffmpeg` on your PATH before launching the server. The server converts the original WMV movies as they play. Without FFmpeg, movies are skipped and quests continue.

## Development

- `npm test` runs the unit and script tests. Some suites read the original game files through `POTC_GAME_DIR`.
- `npm run together` serves the game and its lobbies to the home network, for up to four players. New Game in the main menu asks
  whether to play alone or together, and F3 in the game opens the lobbies. The dev server has lobbies too, for this computer only.
- `npm run build` type-checks and bundles the TypeScript client.
- With the dev server running, open the [guided tour](http://127.0.0.1:5180/?tour) or run `npm run test:tour` with Chrome installed at its standard Windows path.
- Together, "Open a lobby" lets the host start from the beginning, from an autosave, or from any main quest checkpoint in `sbs-checkpoints/`.
- [TODO.md](TODO.md) tracks reverse-engineering findings and remaining work.

## Controls

The same as the patch in the parent folder, with the same numbers from `potc_patch.ini`.
They live in `src/engine/config.ts`.

| Key | Action |
|---|---|
| W A S D | Move and strafe, all at the same speed |
| Mouse | Look; the character always faces the camera |
| Shift | Sprint |
| Space | Jump; hold to rehop on landing |
| E | Use doors and paths, or talk to someone |
| R | Draw or sheathe |
| 1 / 2 | Choose sword or pistol, drawing if needed |
| Left mouse | Attack with the chosen weapon |
| Right mouse | Hold to block |
| Q | Recoil |
| F | Fire pistol |
| Mouse wheel | Zoom the camera, up to 8 m back. All the way in is first person |
| Esc | Release the mouse and open the main menu |
| F6 | A test for multiplayer: step the shirt through red, blue, green, purple and back to white. See Shirts below |
| E or Esc in a screen or conversation | Back out a step, keeping the mouse |
| Mouse wheel in a list | Move an item grid a row |
| W and S at sea | Set more or less sail |
| A and D at sea | Steer |
| Space at sea | Fire the guns on the side the camera looks over: port, starboard, bow or stern |
| M on foot | The map of where you are, with the next task of the main story. Click a door to look at the place behind it. Right click anywhere to zoom out: a room, its street, the island, the world; click an island there to look at it. M or Esc closes. See Maps below |
| M at sea | Open the world map from anywhere |
| Enter on foot | The land command menu: fast travel in towns, potions, talk, open, take, Rush with the perk |
| Tab at sea | Switch to the deck camera or back to the ship camera |
| W A S D, Space on deck | Walk and jump. The mouse buttons also walk forward and back |
| Enter at sea | The command menu: the ship, then her commands (sails, charge, SailTo, abilities, map, moor, board); arrows to choose, Enter to give the order, Esc to put it away |
| Q at sea | Open the same command menu with a cursor. Hover and click icons, or press Q or Esc to close |
| Z at sea | Look through the spyglass, if you have one |
| Shift at sea | Speed time up four times |
| E at sea | Land, within reach of a port or bay; otherwise open the world map |
| W on the world map | Set sail, and she keeps going |
| S on the world map | Stop, and go astern if held |
| A and D on the world map | Steer |
| E on the world map | Sail into the island whose waters you are in |
| F8 (localhost only) | Invulnerable on or off: no harm to you on foot, or to your ship's hull, sails and crew, and she cannot sink |
| F9 (localhost only) | Gold to the maximum |

## What works

- Every model, texture, animation and walk mesh format, audited across the whole install
- The original interface: `mainmenu.c`, the dialog box from `dialog.tga` and the land HUD
- Ship and sailing: the lugger built from its own hull, mast and yard models, the island in the sea,
  speed and steering from `Ship_UpdateParameters` and the sail rule in `rigging.dll`, mooring by the
  islands' own reload lists
- Storms from the `Day Storm` weather: they drift across the map, and sailing into one brings its sky, waves,
  wind, rain, lightning, hull damage and 60 second lock
- Sea fights: broadsides with the ball flight, scatter, reload and hull damage of `sea_ai` and `AIShip.c`,
  ships met on the map at the script's rates, and the map''s date. Other captains sail, fight and run by
  `sea_ai.dll`'s controllers and `AIAttack.c`, and companions take orders. Each ship has her hands on deck, as `PEOPLES_ON_SHIP.dll` moves them
- The world map, from `WorldMap.dll` and `worldmap.sha`: its islands laid out by `wdmInitWorldMap`, the sea's
  three passes with animated waves, models unlit and reflected in the water, and each ship in its nation's model.
  Ships handle, rock, steer round islands, keep clear of each other and fade with distance as the DLL does.
  Wakes, the brass calendar with its sky, the compass, town and shore markers with their nations' flags for every
  place the player has been, and battles between other ships with their gun smoke, which the player can join
- Ships collide, with the damage of `Ship_Ship2ShipCollision` and the weight share and push of `touch.dll`
- Character shadows as `Shadow::Realize` makes them: a 128x128 texture per character, the original blur,
  density and fades, laid over the collision polygons under them. See `src/engine/shadows.ts`
- Portraits from the model table in `characters_init.c`
- Location lights from `lights.ini`, with flicker and coronas, and every baked `shadow.tga`
- All 286 locations, read from the game's own scripts, with baked day lighting
- Walking between locations through their doors
- The patch's player controller: mouse look, equal-speed movement, sprint, Quake-style jumping with
  rehop, ledge stepping, pitch limits
- Skinned, animated player character with clip blending, and camera collision
- Sword and pistol on the belt, moving to the hand on the frames the game's clips call for
- Townspeople from `PROGRAM/Characters/init`: 396 people across 111 locations at noon, by name, model,
  locator, working hours and sword. Citizens, patrols and waitresses stroll between goto points over the
  walk mesh; the rest stand or sit at their posts
- A script VM running the game's own dialogs: all 208 dialog files start and their answers can be followed
- Consequences as `CharactersGroups` keeps them: an alarm that follows you between locations and
  fades about 35 seconds after the last guard saw you, wounds that stay, reputation lost for striking
  anyone with no blade drawn. The dead are replaced on your next visit, as `LAi_CharacterLogin` does.
  Unlike the original, only citizens' fear does not keep the alarm up; only armed people refresh it.
- The patch's item grids in place of the carousel, in the store, item trader, inventory, shipyard and cannons
  screens. See `src/ui/grid.ts`. They read the lists the screens build, so the trading scripts run unchanged
- Chests: `box` locators in 183 locations open through the game's own `itemLogic.c` and `itemsbox.c`, with its loot,
  in the patch's two grids. Click moves a stack, Shift one, right click describes it, and E takes everything and
  then leaves. Their contents go in saves
- Items lying about at `randitem` locators, by `itemLogic.c`'s rules: what they are, and a week to come back
- Shops: stores and item traders run the game's own `store.c` and `itemstrade.c`, on the stock,
  island trade lists and prices from its scripts, drawn from `store.ini` and `itemstrade.ini` with its
  textures and bitmap fonts. Arrow keys, Enter and Esc work as well as the mouse.
- A conversation stops only the person you are talking to, because multiplayer is planned and a shared
  world cannot pause. The original stops the whole game.
- The pistol hits what is under the crosshair, walls stop the shot, and it reloads by itself on the gauge in
  `LAi_GunReloadSpeed`'s time: eight seconds, a fifth less at full skill
- Sword and pistol combat with the damage, block and skill rules of `LAi_fightparams.c`. Armed
  people nearby join the fight, the unarmed cower, and the dead stay where they fall
- Sea height, normals, swimming and wave push from the shipped `sea.dll` and the weather's
  `Sea.Harmonics` (see `src/engine/waves.ts`)
- Shaders rebuilt from `MODULES/Techniques` and `sea.dll`: the sea's bumped reflection, per-vertex
  fresnel and attenuation, sun road and wave foam; the sky box and its fog; surfaces, characters,
  weapons and grass. All values come from `PROGRAM/Weather/Init/Day.c`
- The location scripts' `.tech`, `.level`, `.uvslide`, `.locator` and `.rotate` on each model: windows, rivers,
  waterfalls, light rays and reflective models, from `Techniques/location/maineffects.sha`. `LighthouseLight` is
  only in `models.night`, which the port does not load yet
- Grass from the `.grs` files, sun glow, and every location's ambient from its script type
- Time of day: one clock in the scripts' `Environment`, moved by the map, by location loads and by quests. Each load runs
  `CreateWeatherEnvironment`, which picks one of the 10 weathers and with it the sky, sea, sun, baked lighting and shadow maps.
  Night has its own models, walk patch and lights, and each interior window has a backdrop for the time of day

## What does not exist yet

| Area | Original module | Status |
|---|---|---|
| Script VM | ENGINE.exe | Runs dialogs, shops and interface screens. Quests and boot through `seadogs.c` do not run yet, and a call with no engine behind it does nothing |
| Characters | Location.dll, LocationAI | Townspeople stand where the scripts first put them and do not follow quests or block each other |
| Combat | Location.dll | Experience, the fight perks and the NPC rates of `LAi_fightparams.c` are in. The LAi templates themselves are simplified |
| Interface | XINTERFACE, battle_interface | Main menu, store, item trader, dialog box and a land HUD. Load and Save work on land, kept in the browser, without the screenshots. Options and Credits stay off, the mouse cursor is the system one, and the sea has the navigator and ship icon but no command menu |
| Dialogs | DIALOG.dll | Text panel. No talking heads, voices or the original's dialog camera |
| Sea and sailing | sea, ship, sea_ai, rigging, MAST, WorldMap | Map encounters are the scripts' own, up to four ships of a nation, and two encounters met fighting fight each other. Quest groups sail in line, friend or foe by the scripts' relations. All four charges work, with crew loss, sail damage and fires. Masts do not fall to shot, as in the shipped ship.dll. Boarding runs the original rules and capture screens, without officers,. No tornadoes, ropes or flags. Reflections show the sky, not the land |
| World map | WorldMap.dll | Storm clouds are a ring of sprites, not `WdmCloud`'s particles. No tornadoes. The ship's hit box against islands is a probe ahead of the bow, not `WdmPlayerShip`'s ellipse |
| Weather | WEATHER.dll | All 10 weathers by time of day, but no clouds, and rain only in sea storms |
| Particles | PARTICLES | No fires, smoke or splashes |
| Sound and video | SoundService, WMVideoPlay | Sound is in. Movies need ffmpeg on the machine, which converts them as they play, and are skipped without it |

Five shipped models do not parse: `sky.gm`, `big_sky.gm` and `small_sky.gm` (geometry 1.02, whose
material layout differs) and `light.gm` and `sphere.gm` (another unknown version). No game script
refers to them. Nothing has been checked in the binaries themselves.

The next step is the script VM, because quests, dialogs, NPCs and the interface all run on it. After
that `PROGRAM/seadogs.c` can boot, and each engine class it creates can be ported in turn.

## Shirts

`npm run shirts` writes the player's texture to `shirts/`: `white.png` is the original, and `red.png`, `blue.png`,
`green.png` and `purple.png` are the ones the game wears. Paint on those, keeping them 512x512 and the same layout,
save, and press F6 to reach the colour. Running it again leaves existing files alone, so edits are safe; add
`-- --force` to start over. Without a file the game dyes the shirt by code. They come from a game texture, so the
folder is ignored by git and must not be published.

## Maps

`npm run maps` draws every location, every island and the world from above into `maps/`, once (about 15 seconds): roofs off indoors, and one
picture for locations that look the same. `npm run maps -- Oxbay_town` redoes only that one. M shows them with the
player, the doors, and a gold mark on the way the main story goes. The task lines are in `src/engine/objectives.ts`.
The pictures are made from the game's models, so the folder is ignored by git and must not be published.
`npx tsx tools/landmap-test.ts` checks the map in the real game.

## Checks

`npm run review` (dev server running) opens a guided tour in Chrome for a person to look the game over: each stop
puts you somewhere and says what to look at or judge, and Page Down moves on. The same tour is at
`http://localhost:5180/?tour` in any browser. `npm run test:tour` walks it headless to check every stop sets up. Stops 13–22 visit ten additional ports to review their shipped shoreline foam maps.

`npm run walk` (or `http://localhost:5180/?walk`) is the same for the main quest: 30 steps, each set up as the scripts hold it (quest book, who stands where, the tutorial for step 1), with a small panel on the right. `?walk=9` starts at step 9, `npm run walk -- 9` does the same in Chrome. Page Down / Page Up move between steps; leaving a step's scene ticks it off on the panel. Moving between steps forgives a bad reputation and an alarm, so a brawl in one place does not follow you.

### Side by side with the original

Run `npm run sbs:visual` for a 1024×768 comparison. It checks the Oxbay town gate, then reloads the pier at 07:00 (Morning),
18:00 (Red Sky) and noon (Blue Sky), then visits the sailing view, the store and Alan Milds' dialogue.
Travel can advance the clock slightly. The test skips the story route and never writes checkpoints.
The command prints the path to
`sbs-sessions/<timestamp>/visual.html`. Open it beside the saved PNGs and JSON state files. The report uses
Pillow to measure mean luma in fixed regions. Check alignment and overlays before interpreting differences.
Mismatched locations, times, dialogue states or image dimensions fail the run. Run `npm run sbs:visual -- --town`
for just the walk through the port gate. The two road samples must match within 6 mean luma units and
4 percentage points of pixels below 40 luma. Other brightness differences are for review.

`npm run sbs` starts the retail game from `..\test-install` (windowed, 1024x768) and this port in a Chrome window next to it,
with a control panel underneath, and plays the main quest (the 30 steps of `src/dev/walkthrough-data.ts`) in both by itself.
The test copy of the game comes from `python tools/make_overlay.py ..\test-install`; the harness script (`src/scripts/harness.c`,
put there by `tools/sbs_install.py` on every start) goes only into the test copy, never into the retail install.

- Both games get the same commands: walk the route's next door (teleport onto the door's locator, then use it), teleport to a
  person, talk, answer. Teleporting only happens inside a location, never from one loading screen to the next. Between islands the
  games go through the real sea and the real world map; only the sailing on the map is skipped, by putting the map ship
  at the destination island (the original's debug teleport does the same: `teleport.c`). No ships are met on the way.
- Both players are invulnerable and have all the gold. In the original a script frame handler does it; in the port it is F8/F9.
- After every move the two games' reports are compared: location, doors, who is there, `quest.main_line`, and every line and every
  answer of every conversation. A difference is logged and pauses the run (`--no-autopause` only logs it).
- The **§ key** (the key left of 1; found by scan code, so it works on any layout; Pause/Break also works) is a global hotkey that neither game uses. It pauses both. The panel takes the focus: type a comment and press
  Ctrl+Enter, or § again, saves it. The panel's Pause button does the same as the key. Each pause writes a folder in
  `sbs-sessions/<run>/NNN-reason/` with both games' state (`state-*.json`), a screenshot of each, a save of each
  (`port-save.json`, `original-save.bin`) and `comment.txt`; `comments.md` in the run folder lists them all.
- `--start N` begins at step N of a new game, without the story before it (no checkpoints are saved); `--resume N` loads the checkpoint a run from step 1 saved at step N, `--port-only` / `--orig-only` drive one game, `--no-autopause` logs differences without stopping.

The channel into the original: a script `frame` handler reads `RESOURCE\INI\TEXTS\ENGLISH\harness.txt` (the engine rereads a
language file on every open) and answers with `Trace` lines in `compile.log`. No native code is involved.

`npm run all-test` runs everything below, with the browser tests in real Chrome windows to watch, and ends with a
table of what passed. It starts the dev server if it needs to. Add `-- --quick` to leave out the sweep through every
location, and `-- --input` to include `test:input`, which takes over the mouse. They run one at a time.

    npm test                 controller tests on the real Oxbay walk mesh
    npm run check            type check
    npm run audit:assets     parses every asset in the install
    npm run audit:scripts    parses every game script
    npm run check:shaders    compiles every shader under WebGL's rules, with no browser or GPU
    npm run audit:dialogs    runs every dialog file and lists what they call that is not ported
    npm run test:tutorial    plays the opening from New Game, both ways off the ship
    npm run audit:boot       boots the game's own scripts and fires every quest reaction

These need a running dev server and start a headless Chrome:

    npm run test:browser     screenshots, a door, and loads every location
    npm run test:input       real pointer lock, keyboard and mouse
    npm run test:esc         backs out of F2 with real OS keys, in a real window. Takes the mouse and keyboard
    npm run test:play        talks to someone, fights a soldier, dies and sees the game end
    npm run test:shop        clicks grid tiles at real pixels, turns the wheel, leaves screens with E
    npm run test:map         sails the map, checks every bow against its heading, then rams a ship
    tools/quest-sea-test.ts  quest ships at sea: the invasion, friend and foe, a group sunk
    tools/group-test.ts      fights quests start, group checks and attack orders
    tools/fantom-test.ts     land encounters and monsters, met by the scripts' own rolls
    tools/fort-test.ts       a fort from the first shot to the town's capture
    tools/time-shot.ts       screenshots the same places at each time of day
    tools/look.ts            a screenshot of whatever a line of script sets up
                             add -- --show to watch it in a real window

`test:input` needs the real pointer lock, which holds the mouse even from a headless browser, so do not run it
while something else needs the screen. The others fake the lock inside the page and leave the mouse alone.

## Notes

- The original script compiler is forgiving and the shipped scripts rely on it. `src/script/parser.ts`
  accepts the same mistakes and records each one as a warning: 142 across the game.
- Game data is left-handed. It is kept in game coordinates and mirrored once at the scene root, which
  is why index winding is reversed when geometry is built.
- Skinned vertices are mirrored in x, as the engine does.
- Colour is texture x vertex light x 2, with a second texture multiplying in x 2 more.
- The world draws to a multisampled target. The sea then draws over it in its own scene, reading the
  target's colour and depth to blend as the original blends over the frame buffer.
- `bump.zap` holds real normal maps resting at (0, -1, 0). The sea's basis turns them upward.
- In a location the water reflects only sky and sun. Land reflections need `IslandReflModel`, which only
  exists at sea.
- The sea rests above y = 0, not at it: `sea.dll` lifts it so troughs sit near zero. In Blue Sky the
  surface moves between about 0 and 1.16 m.
- A failed shader shows its compiler log on screen instead of a black page.

## Licence

[GPL-3.0](LICENSE). Parts are translated from [Storm Engine](https://github.com/storm-devs/storm-engine), which is
GPL-3.0, including `src/engine/walkmesh.ts` and `src/engine/skeleton.ts`.

The game's own files are copyrighted and are not covered by that licence, so this project must not be
published with them. `vite build` output has no game data and no server to fetch it from, so a hosted
copy will not run as it stands.
