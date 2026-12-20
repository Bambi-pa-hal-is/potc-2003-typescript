import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { SbsState } from "../../src/dev/sidebyside";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

/** The browser port, driven through window.sbs (src/dev/sidebyside.ts). */
export class PortGame {
  browser!: Browser;
  page!: Page;

  private chrome: ChildProcess | null = null;
  get pid() { return this.chrome?.pid; }

  /** Keeps the port's script Trace lines ("[trace] ...") in a file, to set beside the original's compile.log. */
  traceTo(file: string): void {
    this.page.on("console", (m) => {
      const text = m.text();
      if (text.startsWith("[trace] ")) appendFileSync(file, `${new Date().toLocaleTimeString()}  ${text.slice(8)}
`);
    });
  }

  /** Chrome in an app window (no tabs or address bar), so the test can make it a child of its own window. */
  async start(url: string, x: number, y: number, w: number, h: number): Promise<void> {
    const profile = mkdtempSync(path.join(tmpdir(), "sbs-port-"));
    this.chrome = spawn(
      CHROME,
      [`--app=${url}`, `--user-data-dir=${profile}`, "--remote-debugging-port=9333", "--no-first-run", "--ignore-gpu-blocklist", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", `--window-size=${w},${h}`, `--window-position=${x},${y}`],
      { stdio: "ignore" },
    );
    for (let i = 0; i < 60 && !this.browser; i++) {
      try {
        this.browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (!this.browser) throw new Error("could not reach the port's Chrome");
    for (let i = 0; i < 60 && !this.page; i++) {
      this.page = this.browser.contexts()[0]?.pages().find((p) => p.url().includes("5180")) as Page;
      if (!this.page) await new Promise((r) => setTimeout(r, 500));
    }
    // Chrome slows or stops a page whose window is not in front; this tells it the page is always focused and visible.
    const cdp = await this.page.context().newCDPSession(this.page);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await cdp.send("Page.setWebLifecycleState", { state: "active" }).catch(() => {});
    await this.page.waitForFunction(() => document.querySelector("#overlay.ready"), undefined, { timeout: 240000 });
    await this.page.evaluate(() => document.querySelector("#overlay")?.setAttribute("hidden", ""));
    await this.page.waitForFunction(() => (window as any).sbs && (window as any).potc?.shops?.ui, undefined, { timeout: 240000 });
    await this.page.evaluate(() => (window as any).potc.shops.ui.close());
  }

  async stop(): Promise<void> {
    await this.browser?.close().catch(() => {});
    this.chrome?.kill();
  }

  /** Calls window.sbs[name](...args) in the page. */
  call<T = string>(name: string, ...args: unknown[]): Promise<T> {
    return this.page.evaluate(([n, a]) => (window as any).sbs[n](...(a as unknown[])), [name, args] as const) as Promise<T>;
  }

  /** Puts a save (as saveData gave it) into the port's save store under this name. */
  async putSave(name: string, data: string): Promise<void> {
    await this.page.evaluate(
      async ([n, d]) => {
        const g = (window as any).potc;
        await g.shops.store.write({ name: n, describe: n, time: new Date().toLocaleString(), size: d.length }, d);
      },
      [name, data] as const,
    );
  }

  /**
   * The doors of the loaded location a player cannot reach: their locator lies 8 m or more off the nearest walkable
   * floor, the reach the port allows (Game.updateNearby). Some locations bury the door well under the ground and put a
   * twin on the ground for the player (Oxbay_jungle_03: reload2 at -18 m, reload2_back at the floor).
   */
  async unreachableDoors(): Promise<string[]> {
    return this.page.evaluate(() => {
      const g = (window as any).potc;
      if (!g?.mesh || !g.location || g.loading) return [];
      return (g.location.reloads as { name: string }[])
        .filter((r) => {
          const l = g.findLocator("reload", r.name);
          if (!l) return false;
          const floor = g.mesh.findNearest({ x: l.matrix[12], y: l.matrix[13], z: l.matrix[14] });
          return Math.abs(floor.y - l.matrix[13]) >= 8;
        })
        .map((r) => r.name);
    });
  }

  /** Loads a save from the port's store, the way its load menu does. */
  async load(name: string): Promise<void> {
    await this.page.evaluate(async (n) => {
      await (window as any).potc.loadGame(n);
    }, name);
  }

  state(): Promise<SbsState> {
    return this.call<SbsState>("state");
  }

  async settled(timeoutMs = 60000): Promise<SbsState> {
    const end = Date.now() + timeoutMs;
    let s = await this.state();
    await new Promise((r) => setTimeout(r, 400));
    while (Date.now() < end) {
      s = await this.state();
      if (!s.busy && s.loc) return s;
      await new Promise((r) => setTimeout(r, 300));
    }
    return s;
  }
}
