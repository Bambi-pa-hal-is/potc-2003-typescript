/**
 * A guided tour for a person to look the game over, only offered on localhost with ?tour in the address. Each stop
 * takes the player somewhere and says what to look at or give an opinion on. Page Down goes on to the next stop,
 * Page Up goes back one, Home sets the current stop up again.
 */

// The tour reaches into the game the way the browser tests do: through its own fields, not a public API.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type G = any;

interface Stop {
  title: string;
  /** What to look at, try or have an opinion on. */
  look: string[];
  setup: (g: G, keep: (fn: () => void, ms: number) => void) => Promise<void>;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function settled(g: G): Promise<void> {
  for (let i = 0; i < 600 && (g.loading || g.fade); i++) await wait(100);
}

/** Into open water off Oxbay, with whatever ships and weather are asked for. */
async function atSea(g: G, foes: unknown[] = [], storm = false): Promise<void> {
  await g.enterSea(null, "", { x: 0, z: 0, yaw: 0.8, originX: 0, originZ: 0 }, foes, storm);
  await settled(g);
}

async function onMap(g: G): Promise<void> {
  if (!g.helm) await atSea(g);
  await g.enterMap();
  await settled(g);
  g.generator.update = () => null;
  g.stormGenerator.update = () => null;
}

export const PORT_FOAM_STOPS = [
  ["Redmond", "REDMOND_PORT", "sea_1_back"],
  ["Greenford", "Greenford_port", "reload2_back"],
  ["Greenford (quest version)", "Fake_Greenford_port", "reload2_back"],
  ["Falaise de Fleur harbor", "Falaise_de_fleur_port_01", "sea_back"],
  ["Falaise de Fleur shipyard", "Falaise_de_fleur_port_02", "locationext_back"],
  ["Isla Muelle", "Muelle_port", "reload1_back"],
  ["Concei��o", "Conceicao_port", "reload2_back"],
  ["Douwesen", "Douwesen_port", "reload2_back"],
  ["Quebradas Costillas", "QC_port", "reload1"],
  ["Khael Roa", "KhaelRoa_port", "reload2"],
] as const;

const STOPS: Stop[] = [
  {
    title: "Oxbay port: the log, and rings on the water",
    look: [
      "Top left: lines stack under the action icon, each fading out over about 13 seconds, the rest sliding up.",
      "On the water to your left: rings spread from where steps would fall in water (one every second here).",
      "Opinion: do the rings look like the original's? Is the log the right size and place?",
      "Nothing to do but look; walk about if you like.",
    ],
    setup: async (g, keep) => {
      await g.enter("Oxbay_port", "reload", "reload2_back");
      await settled(g);
      let n = 0;
      const lines = ["A line from the scripts.", "Another, a moment later.", "And a third."];
      keep(() => g.showMessage(lines[n++ % lines.length]), 2500);
      keep(() => {
        const p = g.player.pos;
        const yaw = g.player.bodyYaw;
        g.ringStep({ x: p.x + Math.sin(yaw) * 4 - Math.cos(yaw) * 4, y: 0, z: p.z + Math.cos(yaw) * 4 + Math.sin(yaw) * 4 }, yaw, "walk");
      }, 1000);
    },
  },
  {
    title: "Oxbay jungle: butterflies",
    look: [
      "Butterflies flutter about near you in fair weather by day, settle on the ground and take off again.",
      "In rain or at night there are none, as in the original. The weather is rolled on arrival: Home tries again.",
      "Opinion: their size, speed and how many.",
    ],
    setup: async (g) => {
      await g.enter("Oxbay_Jungle_01", "reload", "");
      await settled(g);
    },
  },
  {
    title: "A fair sea: bow foam, flags, rigging, gulls",
    look: [
      "The ship starts underway. Look for foam along both sides of the bow, including against open water.",
      "Flags stream downwind from the mastheads; ropes and shrouds run between the masts.",
      "Gulls circle high up. Tab puts you on deck, WASD walks and Space jumps. Tab again returns to the helm.",
      "Opinion: the foam's strength, the flags' movement, the rigging's thickness.",
    ],
    setup: async (g) => {
      await atSea(g);
      g.helm.sail = 1;
      g.helm.speed = 10; // Start underway so the speed-dependent bow foam is visible on arrival.
    },
  },
  {
    title: "A storm at sea: rain, waves and lightning",
    look: [
      "Rain should fall in front of the sea everywhere, and hide behind the ship only where the ship is nearer.",
      "The ship rides the swell; now and then lightning flashes and thunder follows.",
      "Opinion: how heavy the rain looks, and the storm's darkness.",
    ],
    setup: async (g) => {
      await atSea(g, [], true);
    },
  },
  {
    title: "Battle damage: sail holes and scorch marks",
    look: [
      "Your sails are at 45%: ragged holes are torn through them, spread over every sail.",
      "Scorch marks (blots) were laid where pretend balls struck the port side of the hull.",
      "Opinion: the size and shape of the holes, and how dark the marks are.",
    ],
    setup: async (g) => {
      await atSea(g);
      g.flagship.sp = g.flagship.fit.maxSp * 0.45;
      const h = g.helm;
      const shoot = (dy: number, along: number) =>
        g.markHull(g.flagship, { x: h.x + Math.sin(h.yaw) * along, y: g.shipY + dy, z: h.z + Math.cos(h.yaw) * along, yaw: h.yaw + Math.PI / 2 });
      shoot(1, 0);
      await wait(1500);
      for (let i = 0; i < 10; i++) shoot(0.5 + (i % 3) * 0.6, -5 + i);
      g.seaYaw = h.yaw + Math.PI / 2;
      g.seaPitch = 0.15;
    },
  },
  {
    title: "A sea fight",
    look: [
      "Both ships hold position broadside to broadside. Aim the camera at the enemy and press Space to fire.",
      "She reloads and fires back. Boarding is disabled for this stop. F8 makes you invulnerable.",
      "Opinion: how do the broadsides, reloads and damage feel?",
    ],
    setup: async (g) => {
      const type = g.shops.randomShip();
      const yaw = 0.8;
      const distance = 45;
      await atSea(g, [{ type, yaw, x: distance * Math.cos(yaw), z: -distance * Math.sin(yaw), sails: "parus_england.tga" }]);
      const hold = (helm: G) => {
        helm.speed = helm.sail = helm.rotate = 0;
        helm.step = () => {};
      };
      hold(g.helm);
      for (const enemy of g.enemies) {
        g.turnHostile(enemy);
        hold(enemy.war.helm);
        g.session.vm.call("Character_SetAbordageEnable", [enemy.captain, 0]);
      }
      g.seaYaw = yaw + Math.PI / 2;
    },
  },
  {
    title: "A burning ship",
    look: [
      "The ship ahead is on fire in several places: flames and smoke rise from her decks.",
      "The flames used to be painted over by the sea behind them (as the rain was); they should now show against the water and hide only behind nearer things.",
      "Opinion: does the fire look right, and is anything still drawn wrongly? Your own ship is on fire too (F8 keeps her afloat).",
    ],
    setup: async (g) => {
      const type = g.shops.randomShip();
      await atSea(g, [{ type, x: 50, z: 50, sails: "parus_england.tga" }]);
      const light = (war: G) => war.firePlaces.slice(0, 4).forEach((_: unknown, i: number) => war.fires.push({ place: i, next: 0, left: 120 }));
      if (g.enemies[0]) light(g.enemies[0].war);
      light(g.flagship);
    },
  },
  {
    title: "A ship going down: two minutes of wreck",
    look: [
      "The ship ahead has just been sunk. For two minutes foam breaks out round where she went and planks keep coming up.",
      "Opinion: is it too much or too little? Do the planks drift sensibly?",
    ],
    setup: async (g) => {
      const type = g.shops.randomShip();
      await atSea(g, [{ type, x: 45, z: 45, sails: "parus_england.tga" }]);
      await wait(1500);
      const foe = g.enemies[0];
      if (foe) {
        foe.war.hp = 0;
        foe.war.sinking = true;
      }
    },
  },
  {
    title: "The command menu at sea",
    look: [
      "Enter opens the menu: your ship first, then her commands. Arrows choose, Enter gives the order, Esc puts it away.",
      "Q opens the same menu with a cursor. Hover to highlight an icon and click to select it.",
      "Try Sails, Reload (charges) and SailTo. Opinion: does it feel like the original's menu?",
    ],
    setup: async (g) => {
      const type = g.shops.randomShip();
      await atSea(g, [{ type, x: 600, z: 600, sails: "parus_england.tga" }]);
    },
  },
  {
    title: "The world map: storm clouds, calendar, compass, wakes",
    look: [
      "A dark storm bank turns off your bow. Sail into it to enter a storm at sea.",
      "Top right: the calendar's brass dial with its rolling date and the sky window. Bottom right: the compass.",
      "W to sail: a faint wake trails behind. Opinion: the clouds' look, and where the dial and compass sit.",
    ],
    setup: async (g) => {
      await onMap(g);
      const s = g.mapShip;
      await g.addMapStorm({ x: s.x + Math.sin(s.yaw) * 110, z: s.z + Math.cos(s.yaw) * 110, dirX: 0, dirZ: 0, speed: 0, life: 900 });
    },
  },
  {
    title: "The world map: running aground",
    look: [
      "You face Oxbay. Hold W and sail into the coast.",
      "The ship should be pushed back off the land and turned away from it, not stop dead or slide over it.",
      "Opinion: does it feel right?",
    ],
    setup: async (g) => {
      await onMap(g);
      const s = g.mapShip;
      const isl = g.mapIslands.find((i: G) => i.id === "Oxbay") ?? g.mapIslands[0];
      if (isl) s.yaw = Math.atan2(isl.centreX - s.x, isl.centreZ - s.z);
    },
  },
  {
    title: "The world map: a battle between two ships",
    look: [
      "Two ships at war hold position just ahead for this review. Watch the smoke from their broadsides.",
      "Sail near and E joins the battle at sea, where they go on fighting each other.",
      "Opinion: the smoke on the map, and the battle at sea.",
    ],
    setup: async (g) => {
      await onMap(g);
      g.mapShip.x = 0;
      g.mapShip.z = 150;
      g.mapShip.yaw = 0;
      const Ship = g.mapShip.constructor;
      const first = { kind: "warring", ship: new Ship(6, 170, 0), life: 900, goal: null, nation: 0, fadeIn: 1, fade: 1 } as G;
      first.partner = { kind: "warring", ship: new Ship(-6, 170, Math.PI), life: 900, goal: null, nation: 0, fadeIn: 1, fade: 1, partner: first };
      for (const entry of [first, first.partner]) {
        entry.ship.speed = 0;
        entry.ship.steer = () => {};
      }
      for (let i = 0; i < 40 && !g.encounters.some((x: G) => x.e.kind === "warring"); i++) g.addEncounter(first);
      for (const entry of g.encounters) {
        if (!entry.smoke || (entry.e !== first && entry.e !== first.partner)) continue;
        let firstRoll = true;
        entry.smoke.sim.update(0.05, entry.e.ship, 1, () => {
          if (!firstRoll) return Math.random();
          firstRoll = false;
          return 0;
        });
      }
    },
  },
  ...PORT_FOAM_STOPS.map(([name, location, locator]): Stop => ({
    title: `${name}: shoreline foam`,
    look: ["Look along the waterline for foam around the shore. Walk along the waterfront to see it from different angles."],
    setup: async (g) => {
      await g.enter(location, "reload", locator);
      await settled(g);
    },
  })),
  {
    title: "End of the tour",
    look: ["That is all. Page Up goes back; reload the page without ?tour to play normally."],
    setup: async () => {},
  },
];

export async function startTour(g: G): Promise<void> {
  const panel = document.createElement("div");
  panel.style.cssText =
    "position:fixed;left:50%;bottom:12px;transform:translateX(-50%);max-width:760px;width:calc(100% - 32px);" +
    "background:rgba(10,14,20,0.82);color:#f3ead2;font:14px/1.45 Georgia,serif;padding:10px 16px;border:1px solid #a88a4a;" +
    "border-radius:6px;pointer-events:none;z-index:50;white-space:normal";
  document.body.appendChild(panel);
  const show = (html: string) => (panel.innerHTML = html);

  // Wait for the boot and the main menu, then start as the tests do: in Oxbay's port, without the invasion.
  show("Tour: waiting for the game to load…");
  for (let i = 0; i < 1800 && !g.shops?.ui?.open; i++) await wait(100);
  g.shops?.ui?.close();
  g.session.player.path("quest", false)?.children.delete("story_leavingoxbay");

  let index = 0;
  let busy = false;
  let timers: number[] = [];
  const keep = (fn: () => void, ms: number) => timers.push(window.setInterval(fn, ms));
  const go = async (to: number) => {
    if (busy) return;
    busy = true;
    for (const t of timers) clearInterval(t);
    timers = [];
    index = Math.max(0, Math.min(STOPS.length - 1, to));
    const stop = STOPS[index];
    show(`<b>Stop ${index + 1} of ${STOPS.length}: ${stop.title}</b><br>Setting up…`);
    try {
      g.shops?.ui?.open && g.shops.ui.close();
      g.closeDialog?.();
      await stop.setup(g, keep);
    } catch (e) {
      console.warn("tour", e);
    }
    const items = stop.look.map((l) => `<li>${l}</li>`).join("");
    show(`<b>Stop ${index + 1} of ${STOPS.length}: ${stop.title}</b><ul style="margin:6px 0 6px 18px;padding:0">${items}</ul><span style="color:#c9b27a">Page Down: next stop · Page Up: back · Home: set this one up again</span>`);
    busy = false;
  };
  addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.code === "PageDown") void go(index + 1);
    else if (e.code === "PageUp") void go(index - 1);
    else if (e.code === "Home") void go(index);
    else return;
    e.preventDefault();
  });
  await go(0);
}
