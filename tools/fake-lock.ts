import type { Page } from "playwright-core";

/**
 * Pointer lock reaches past the browser and holds the real cursor, even headless, and the game takes keys and
 * clicks only while it has the lock. So the page is told it has it and the real one is never asked for, which
 * leaves the mouse to whoever is at the machine. Only tools/input-test.ts wants the real thing.
 *
 * It also defines __name, which tsx calls in the functions sent to page.evaluate.
 */
export async function fakePointerLock(page: Page): Promise<void> {
  await page.addInitScript("window.__name = (f) => f");
  await page.addInitScript(`
    window.lockRequests = 0;
    let held = null;
    const changed = () => document.dispatchEvent(new Event("pointerlockchange"));
    Object.defineProperty(Document.prototype, "pointerLockElement", { get: () => held });
    Element.prototype.requestPointerLock = function () {
      window.lockRequests++;
      held = this;
      changed();
      return Promise.resolve();
    };
    Document.prototype.exitPointerLock = function () {
      if (!held) return; // no event then, as in a real browser
      held = null;
      changed();
    };
  `);
}
