import { chromium } from "playwright-core";
import { PORT_FOAM_STOPS } from "../src/dev/tour";
import { fakePointerLock } from "./fake-lock";

/** Walks the guided tour headless, checking every stop sets up without errors. Needs a running dev server. */
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await fakePointerLock(page);
const errors: string[] = [];
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text());
  if (m.type() === "warning" && m.text().startsWith("tour")) errors.push(m.text());
});
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
await page.goto("http://127.0.0.1:5180/?tour");
await page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 180000 });
await page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
const panel = () => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.textContent?.startsWith("Stop "))?.textContent ?? "");
let bad = 0;
for (let stop = 1; ; stop++) {
  const ready = await page
    .waitForFunction((n) => [...document.querySelectorAll("div")].some((d) => d.textContent?.startsWith(`Stop ${n} of`) && d.textContent.includes("Page Down")), stop, { timeout: 90000 })
    .then(() => true)
    .catch(() => false);
  const text = await panel();
  const where = await page.evaluate(() => { const g = (window as any).potc; return g.mapShip ? "map" : g.helm ? "sea" : g.location?.id; });
  console.log(`${ready ? "ok  " : "FAIL"} ${text.slice(0, 70)} [${where}]`);
  if (!ready) bad++;
  const port = PORT_FOAM_STOPS[stop - 13];
  if (ready && port) {
    const loaded = await page.evaluate((id) => {
      const g = (window as any).potc;
      return g.location?.id === id && !!g.shoreMap;
    }, port[1]);
    console.log(loaded ? "ok   shipped port foam map loaded" : "FAIL shipped port foam map unavailable");
    if (!loaded) bad++;
  }
  if (ready && stop === 4) {
    const rain = await page.evaluate(() => {
      const g = (window as any).potc;
      const blocks = g.rain?.group.children;
      if (blocks?.length !== 4 || g.rain.group.parent !== g.afterSea) return false;
      const block = blocks[0];
      const vertical = block.position.clone().set(0, 1, 0).applyQuaternion(block.quaternion);
      const before = block.position.y;
      g.rain.update(0.01, g.camera.position);
      return Math.hypot(vertical.x, vertical.z) > 0.01 && block.position.y < before;
    });
    console.log(rain ? "ok   storm rain falls in four tilted blocks" : "FAIL storm rain block motion");
    if (!rain) bad++;
    const strike = await page.evaluate(() => {
      const g = (window as any).potc;
      if (!g.lightning) return false;
      const states = g.session.vm.globals.get("interfacestates");
      const launched = states.get("Launched");
      states.set("Launched", 1);
      g.lightning.next = 0;
      g.updateLightning(0);
      const skipped = !g.lightning.bolt.visible && g.lightning.next > 0;
      states.set("Launched", launched);

      const random = Math.random;
      try {
        Math.random = () => 0.25; // Far strike at 1500 m, with thunder.
        g.lightning.thunder = [];
        g.lightning.next = 0;
        g.updateLightning(0);
      } finally {
        Math.random = random;
      }
      const drawn = skipped && g.lightning.thunder[0]?.delay === 0.004 && g.lightning.bolt.visible &&
        g.lightning.flash.visible && g.lightning.columns === 4 && g.lightning.bolt.material.map.repeat.x === 0.25;
      const strike = g.lightning;
      strike.life = 0.064; // 64 & 32 is zero.
      g.updateLightning(0);
      const dark = !strike.bolt.visible && !strike.flash.visible;
      strike.life = 0.04; // 40 & 32 is set.
      g.updateLightning(0);
      const lit = strike.bolt.visible && strike.flash.visible;
      g.updateLightning(0.05);
      const fading = strike.bolt.material.color.r === 0.5 && strike.flash.material.color.r === 0.5;
      g.updateLightning(0.05);
      return drawn && dark && lit && fading && !strike.bolt.visible && !strike.flash.visible;
    });
    console.log(strike ? "ok   storm lightning atlas, flicker, glow and fade" : "FAIL storm lightning timing or rendering");
    if (!strike) bad++;
  }
  if (!ready || /of (\d+)/.exec(text)?.[1] === String(stop)) {
    if (text.startsWith(`Stop ${stop} of ${stop}`) || !ready) break;
  }
  await page.waitForTimeout(1500);
  if (ready && stop === 1) {
    const shore = await page.evaluate(() => {
      const g = (window as any).potc;
      const { sea, renderer } = g;
      const gl = renderer.getContext();
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const read = () => {
        g.draw();
        const pixels = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      const depth = sea.material.uniforms.shoreDepth;
      const cutoff = depth.value;
      try {
        const withFoam = read();
        if (!sea.material.uniforms.hasShoreMap.value) return 0;
        depth.value = 0.001;
        const withoutFoam = read();
        let changed = 0;
        for (let i = 0; i < withFoam.length; i += 4) {
          if (Math.abs(withFoam[i] - withoutFoam[i]) +
              Math.abs(withFoam[i + 1] - withoutFoam[i + 1]) +
              Math.abs(withFoam[i + 2] - withoutFoam[i + 2]) >= 12) changed++;
        }
        return changed;
      } finally {
        depth.value = cutoff;
      }
    });
    console.log(`${shore >= 250 ? "ok  " : "FAIL"} shipped shoreline map changes ${shore} pixels in Oxbay`);
    if (shore < 250) bad++;
    const swim = await page.evaluate(() => {
      const g = (window as any).potc;
      const { player, mesh, waterRings } = g;
      if (!player.water || !waterRings) return "water rings are unavailable";
      const { indices, vertices, triangleCount } = mesh.ptc;
      for (let triangle = 0; triangle < triangleCount; triangle++) {
        const a = 3 * indices[3 * triangle];
        const b = 3 * indices[3 * triangle + 1];
        const c = 3 * indices[3 * triangle + 2];
        const x = (vertices[a] + vertices[b] + vertices[c]) / 3;
        const y = (vertices[a + 1] + vertices[b + 1] + vertices[c + 1]) / 3;
        const z = (vertices[a + 2] + vertices[b + 2] + vertices[c + 2]) / 3;
        if (player.water.sample(x, z).y - y < 2) continue;
        const start = { ...player.pos };
        const yaw = player.viewYaw;
        player.place(mesh, { x, y, z }, yaw);
        waterRings.clear();
        let result = "no ring at the swimmer";
        for (let frame = 0; frame < 70; frame++) {
          g.frame(0.05);
          if (player.isSwim && waterRings.rings.some((ring: any) =>
            ring.kind === "swim" && Math.hypot(ring.x - player.pos.x, ring.z - player.pos.z) < 0.2)) {
            result = "";
            break;
          }
        }
        player.place(mesh, start, yaw);
        return result;
      }
      return "no submerged walkmesh triangle";
    });
    console.log(swim ? `FAIL swim ring: ${swim}` : "ok   Oxbay swim stroke creates a ring at the player");
    if (swim) bad++;
  }
  if (ready && stop === 3) {
    const foam = await page.evaluate(() => {
      const g = (window as any).potc;
      const sides = [...g.foams.values()].flatMap((entry: any) => entry.sides);
      if (!sides.length || !sides.every((side: any) =>
        side.hull.some((row: any[]) => row.some((point) => Math.abs(point.x) > 0.5)))) return 0;
      const gl = g.renderer.getContext();
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const read = () => {
        g.draw();
        const pixels = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      const seaVisible = g.sea.scene.visible;
      try {
        // Keep the hull in frame so this verifies foam actually visible from the normal camera.
        const withFoam = read();
        for (const { mesh } of sides) mesh.visible = false;
        const withoutFoam = read();
        g.sea.scene.visible = false;
        const withoutSea = read();
        let changed = 0;
        for (let i = 0; i < withFoam.length; i += 4) {
          if (withoutFoam[i] === withoutSea[i] && withoutFoam[i + 1] === withoutSea[i + 1] &&
              withoutFoam[i + 2] === withoutSea[i + 2]) continue;
          if (Math.abs(withFoam[i] - withoutFoam[i]) +
              Math.abs(withFoam[i + 1] - withoutFoam[i + 1]) +
              Math.abs(withFoam[i + 2] - withoutFoam[i + 2]) >= 6) changed++;
        }
        return changed;
      } finally {
        for (const { mesh } of sides) mesh.visible = true;
        g.sea.scene.visible = seaVisible;
      }
    });
    console.log(`${foam >= 10 ? "ok  " : "FAIL"} bow foam changes ${foam} water pixels with the hull in frame`);
    if (foam < 10) bad++;
    const openSea = await page.evaluate(() =>
      !(window as any).potc.sea.material.uniforms.hasTerrainDepth.value);
    if (!openSea) bad++;
    const deck = await page.evaluate(() => {
      const g = (window as any).potc;
      const start = g.shipModel.deckStart;
      g.toggleCamera();
      const view = g.deckView;
      if (!start || !view || !g.shipModel.deckPath) return false;
      const atLocator = view.x === start.x && view.z === start.z && view.floor < start.y;
      const sail = g.helm.sail;
      g.input.forward = true;
      for (let i = 0; i < 8; i++) g.updateSea(1 / 60);
      g.input.forward = false;
      g.input.right = true;
      for (let i = 0; i < 8; i++) g.updateSea(1 / 60);
      g.input.right = false;
      g.input.jumpPressed = true;
      g.updateSea(1 / 60);
      const passed = atLocator && view.z > start.z + 0.1 && view.x > start.x + 0.1 &&
        view.jump > 0 && g.helm.sail === sail;
      g.toggleCamera();
      return passed;
    });
    console.log(deck ? "ok   deck camera starts at the original locator, walks and jumps" : "FAIL deck camera movement");
    if (!deck) bad++;
  }
  if (ready && stop === 6) {
    const duel = await page.evaluate(() => {
      const g = (window as any).potc;
      const enemy = g.enemies[0];
      if (!enemy?.hostile) return false;
      const theirHelm = enemy.war.helm;
      const distance = Math.hypot(theirHelm.x - g.helm.x, theirHelm.z - g.helm.z);
      return g.helm.speed === 0 && theirHelm.speed === 0 &&
        Math.abs(distance - 45) < 0.01 && !g.shops.canBeBoarded(enemy.captain);
    });
    console.log(duel ? "ok   sea duel stays stationary with boarding disabled" : "FAIL sea duel setup");
    if (!duel) bad++;
  }
  if (ready && stop === 5) {
    const sails = await page.evaluate(() => {
      const g = (window as any).potc;
      return g.shipModel?.sails.some((sail: any) => {
        const { geometry, material } = sail.mesh;
        return material.uniforms.holeMap.value && geometry.getAttribute("holes").getX(0) > 0;
      }) ?? false;
    });
    console.log(sails ? "ok   damaged sails use the shipped tear atlas" : "FAIL damaged sail atlas setup");
    if (!sails) bad++;
  }
  if (ready && stop === 7) {
    const fire = await page.evaluate(() => {
      const g = (window as any).potc;
      const pool = g.fireEffects?.flame.pool ?? [];
      const active = pool.filter((p: any) => p.sprite.visible && p.age > 0.1);
      return active.length > 1 && new Set(active.map((p: any) => p.sprite.material.rotation)).size > 1 &&
        active.some((p: any) => Math.hypot(p.direction.x, p.direction.z) > 0.01);
    });
    console.log(fire ? "ok   flame particles vary in direction and spin" : "FAIL fire particle variation");
    if (!fire) bad++;
  }
  if (ready && stop === 12) {
    const battle = await page.evaluate(() => {
      const g = (window as any).potc;
      const pair = g.encounters.filter((entry: any) => entry.e.kind === "warring");
      return pair.length === 2 && pair.every((entry: any) =>
        entry.e.ship.speed === 0 && entry.e.ship.z === 170 && entry.smoke?.sim.puffs.length > 0);
    });
    console.log(battle ? "ok   the map battle stays in view and fires smoke" : "FAIL map battle preview");
    if (!battle) bad++;
  }
  if (ready && stop === 10) {
    const clouds = await page.evaluate(() => {
      const g = (window as any).potc;
      const puffs = g.storms.flatMap((entry: any) => entry.clouds.flatMap((cloud: any) => cloud.sprites));
      const white = g.ambientClouds?.sprites.flat(2) ?? [];
      return white.length >= 96 && white.every((puff: any) => puff.material.color.getHex() === 0xffffff) &&
        puffs.length >= 12 && puffs.every((puff: any) => {
          const color = puff.material.color.getHex();
          return ((color >= 0x48484c && color <= 0x4f4f54) || color === 0xa0cfff) &&
            puff.material.opacity > 0 && puff.material.opacity < 1;
        });
    });
    console.log(clouds ? "ok   the map draws white ambient clouds separately from dark storm puffs" : "FAIL map cloud layers");
    if (!clouds) bad++;
    const flash = await page.evaluate(() => {
      const g = (window as any).potc;
      const entry = g.storms[0];
      if (!entry?.clouds.length) return false;
      const { cloud, sprites } = entry.clouds[0];
      cloud.update(0.31);
      cloud.lightningWait = 2;
      cloud.update(0);
      g.placeMapCloud(cloud, sprites, entry.storm.x, 30, entry.storm.z);
      return sprites.some((sprite: any) => sprite.material.color.getHex() === 0xa0cfff);
    });
    console.log(flash ? "ok   map lightning flashes a storm puff blue-white" : "FAIL map lightning tint");
    if (!flash) bad++;
  }
  await page.keyboard.press("PageDown");
}
console.log("errors:", errors.join("\n") || "none");
await browser.close();
process.exit(bad || errors.length ? 1 : 0);
