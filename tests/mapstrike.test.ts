import { describe, expect, it } from "vitest";
import { MapShip } from "../src/engine/worldmap";

describe("WdmShip striking land", () => {
  it("stops her, pushes her off the land and turns her away from it", () => {
    const ship = new MapShip(0, 0, 0, () => 0.5);
    ship.goForward = true;
    ship.speed = 3;
    // Land ahead and a little to starboard (+x is starboard with the bow on +z).
    ship.strike(1, 5);
    expect(ship.speed).toBe(0);
    expect(ship.goForward).toBe(false);
    expect(ship.slideZ).toBeLessThan(0);
    expect(ship.slideX).toBeLessThan(0);
    expect(ship.turn).toBeLessThan(0); // to port, away from it
    const z = ship.z;
    ship.step(0.5, { forward: false, back: false, left: false, right: false });
    expect(ship.z).toBeLessThan(z);
  });

  it("pushes harder the faster she went, a crawl as hard as 0.8", () => {
    const slow = new MapShip(0, 0, 0);
    slow.speed = 0.2;
    slow.strike(0, 5);
    const fast = new MapShip(0, 0, 0);
    fast.speed = 4;
    fast.strike(0, 5);
    expect(slow.slideZ).toBeCloseTo(-0.64);
    expect(fast.slideZ).toBeLessThan(slow.slideZ);
  });

  it("turns twice as hard off land ahead as off land astern", () => {
    const ahead = new MapShip(0, 0, 0);
    ahead.strike(1, 1);
    const astern = new MapShip(0, 0, 0);
    astern.strike(1, -1);
    expect(Math.abs(ahead.turn)).toBeCloseTo(Math.min(0.7, 2 * Math.abs(astern.turn)));
  });
});
