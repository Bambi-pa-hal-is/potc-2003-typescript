# NPC entry and movement comparison

The main quest comparison (`npm run sbs`) shares the AI test's seed controls. It defaults to 12345. Use `npm run sbs -- --seed 42` for another unsigned 32-bit seed or `npm run sbs -- --unseeded` for ordinary gameplay randomness. The visual sweep retains its existing default unless given an explicit seed.

The quest runner resets the streams before each new game, the initial pier reload, checkpoint loads, quest steps and matching planned travel hops. This limits how far earlier differences in random draws carry forward. A resumed game starts a fresh sequence at the checkpoint. Each successful reset appears in the session's `run.log`. Timing and different AI decisions can still lead to different paths.

Run `npm run watch:ai` for a 90-second live view of Oxbay port. The original opens on the left and the port on the right. The test selects a shared moving NPC, preferring one moving in both games. The port displays the name, elapsed time and separation. To select a character, run `npm run watch:ai -- --npc "Beatrice Applegate" --seconds 60`. Use `--locations` and `--entries` to change the destination. Watch mode defaults to one entrance per location and uses ordinary randomness unless you supply `--seed`.

The test repositions each player near the NPC every frame. Obstacles can briefly block the camera, and the player's presence may affect NPC movement. Use the stationary comparison below to measure paths without following.

Run `npm run test:ai` from web. Close any running original game first. The runner uses the existing harness in `test-install`, starts Chrome and Vite if needed, and closes its game processes afterward. It does not patch the retail install.

For a quick check: `npx tsx tools/ai-test.ts --locations Oxbay_port --seconds 5`.

Options: `--locations Oxbay_port,Oxbay_town`, `--entries Reload1`, `--seconds 20`, `--interval 1`, `--hour 12`, `--tolerance 2`, `--seed 12345` (default), `--repeat 2`, `--out <directory>`. Exit 0 means comparisons agree within tolerance, including requested same-seed repeats; 1 means differences were observed; 2 means incomplete capture or a runner error.

The sweep discovers ports and towns from the port's location table and incoming reload locators. Each entry starts a fresh game in both engines, sets the same hour, loads the destination through their existing sail/reload command, waits for both load holds, captures entry positions, and releases both simulations together. The player stands still while every living spawned NPC is sampled. This tests destination initialization, not the full walk through a source door or a quest playthrough. `coverage.json` records discovered locations and entry locators. Locations absent from the port table cannot be discovered by this sweep.

Open the emitted `report.html` for per-character top-down paths, separation over time, accumulated travel, first divergence, side by side positions and end screenshots. `results.json` retains raw states. `--repeat 2` compares each game with its own first run, so repeatability is measured independently of cross-game agreement. Missing and extra IDs are reported rather than silently paired. Integer x,z,y telemetry has a default tolerance of two game units. Sampling uses wall time; capture duration bounds capture separation. Different frame rates and loading hooks limit exact equivalence. Quest-driven location changes stop that entry with an error.

Both gameplay generators use the original MSVC recurrence (state * 214013 + 2531011, uint32, then bits 16…30). Scripts and location movement have separate streams. The port's script `rand(n)` in this test matches the observed original multiply/divide/clamp conversion. Port NPC loading runs in character order in seeded tests, so asynchronous model loading cannot reorder these draws. Rendering and sound keep their ordinary random sources.

`seed-original.py` only admits the known hashes and the running executable under `test-install`. It seeds ENGINE.exe's global state and wraps Location.dll's CRT thread-state lookup in memory to seed the next calling thread. The original Location rand recurrence and thread-local state remain in use. No retail files are changed. Other native modules and additional threads are outside this seed control. Original evidence: ENGINE.exe rand at RVA 0x4dc8a, global state RVA 0x6c8d0; integer conversion at 0x434200; Location.dll rand at RVA 0x2d72d. Retained dossiers are in `sbs-sessions/ai-rng-*-evidence.json` and `ai-rng-engine-complete.json`.

A shared seed does not synchronize random-call order, AI algorithms or frame timing. The original walking script draws randomness per frame; the port currently approximates some walking choices. Do not treat seeded paths as reproducible until the repeat check passes. The five-second Reload1 smoke test with seed 12345 reproduced the port within 1 unit but the original differed by up to 5.39 units. Fixed simulation timing and matching decision order remain unresolved.

To regenerate plots from an existing capture without launching games, run `npx tsx tools/ai-report.ts <path-to-results.json>` and open its `movement.html`.

Repeat at different hours to check daytime/nighttime spawns. These are fresh-game observations, not coverage of every character across all possible story and combat states.

Each entrance now launches a fresh original process. Starting New Game again while a location is active can leave citizens waiting 60 seconds with no destination. Inspect `samples[].original.walkInfo` in the JSON for the original template, state, timer limit and locator. Use `--unseeded` for a stationary observation with normal random draws.

The original script calls FindForvardLocator in Location.dll. The native routine ranks available locators by horizontal alignment with the character's facing direction. Its comparison treats a previous winning index of zero as unset. The local analysis bundle is `sbs-sessions/citizen-locator-evidence.json`. Relevant evidence IDs are `ev_923954fc68034cb53c5657523c8902be3b75d21cc1d2d6de08d9d4ee4c2ba24d` for selection and `ev_12cb8aeca1409830422cb6679354be93f4072aab1e86f9853775ec4be62d0e20` for occupancy. The port uses standard character dimensions for the occupancy check.
