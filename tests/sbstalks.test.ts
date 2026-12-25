import { expect, it } from "vitest";
import { compareTalks, TalkTracker, type TalkState } from "../tools/sbs/talks";

const at = (dlg: boolean, spos: [number, number, number] | null = null, loc = "Oxbay_tavern"): TalkState => ({ loc, dlg, speaker: "Fra_arrester_01", pos: [0, 3, 0], spos });

it("notes where the speaker stands and how long they took since the load", () => {
  const talks = new TalkTracker();
  talks.see(at(false), 1000);
  talks.see(at(false), 5000);
  talks.see(at(true, [0, 0, 1.5]), 9000);
  talks.see(at(true, [0, 0, 0.2]), 9500);
  expect(talks.start).toEqual({ speaker: "Fra_arrester_01", flat: 1.5, height: 3, after: 8 });
  talks.see(at(false), 20000);
  talks.see(at(true, [2, 3, 0]), 23000);
  expect(talks.start?.after).toBe(3);
});

it("calls out a talk from the floor below, from too far off, and too soon", () => {
  const original = { speaker: "", flat: 1.5, height: 0, after: 8 };
  expect(compareTalks({ ...original }, original).wrong).toBeNull();
  expect(compareTalks({ ...original, height: 3 }, original).wrong).toBe("from another floor");
  expect(compareTalks({ ...original, flat: 4 }, original).wrong).toBe("from farther away");
  expect(compareTalks({ ...original, after: 4 }, original).wrong).toBe("too soon");
});
