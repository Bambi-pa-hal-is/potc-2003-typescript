import { describe, expect, it } from "vitest";
import { bearing, destination, isDestination, nextStep } from "../src/engine/hints";

/** The ids the locations table spells out, asked for in any case. */
const IDS = ["Oxbay_port", "Oxbay_tavern", "Redmond_townhall", "Falaise_de_fleur_port_01", "Falaise_de_fleur_church", "Pirate_Fort"];
const known = (id: string) => IDS.find((x) => x.toLowerCase() === id.toLowerCase());

describe("the way on from the logbook", () => {
  it("takes the last sentence that is neither a scrap nor a story", () => {
    expect(nextStep("We made port at last.  I should speak to the governor. Aye!")).toBe("I should speak to the governor.");
    expect(nextStep("Hm.")).toBe("Hm.");
    expect(nextStep(`${"word ".repeat(40)}end.`)).toHaveLength(150);
  });

  it("finds the building in the town the entry names last", () => {
    expect(destination("A task", "I left Oxbay. The governor of Redmond waits for me.", known)).toBe("Redmond_townhall");
    expect(destination("A task", "Ask the padre on Falaise de Fleur about it.", known)).toBe("Falaise_de_fleur_church");
  });

  it("falls back on the town's port, and then on the nearest building of the kind", () => {
    expect(destination("A task", "I had better sail for Oxbay at once.", known)).toBe("Oxbay_port");
    expect(destination("A task", "Falaise de Fleur is where I must go.", known)).toBe("Falaise_de_fleur_port_01");
    expect(destination("A task", "They say he drinks in some tavern.", known)).toBe("*tavern");
    expect(destination("A task", "I have to think this over properly.", known)).toBe("");
  });

  it("knows the place when it is reached", () => {
    expect(isDestination("*tavern", "Oxbay_Tavern")).toBe(true);
    expect(isDestination("Oxbay_port", "oxbay_PORT")).toBe(true);
    expect(isDestination("Oxbay_port", "Oxbay_tavern")).toBe(false);
  });

  it("says which way, for someone looking along +z or +x", () => {
    expect(bearing(0, 5, 0)).toBe("ahead");
    expect(bearing(5, 0, 0)).toBe("right");
    expect(bearing(-5, 0, 0)).toBe("left");
    expect(bearing(0, -5, 0)).toBe("behind");
    expect(bearing(5, 0, Math.PI / 2)).toBe("ahead");
  });
});
