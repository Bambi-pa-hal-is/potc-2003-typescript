import { describe, expect, it } from "vitest";
import { Vm } from "../src/script/vm";

const answer = (test: string): unknown => {
  const vm = new Vm();
  vm.load(`int f(string s) { if (${test}) { return 1; } return 0; }`, "test.c");
  return vm.call("f", ["ransom"]);
};

// ENGINE.exe 0x422444: a number or a yes on the left and text on the right come to no.
describe("text beside || and &&", () => {
  it("never makes a yes on the right of ||", () => {
    expect(answer('s == "search" || "sign" || "tail"')).toBe(0);
  });
  it("leaves a yes on the left alone", () => {
    expect(answer('s == "ransom" || "sign" || "tail"')).toBe(1);
  });
  it("is a no on the right of &&", () => {
    expect(answer('s == "ransom" && "sign"')).toBe(0);
  });
  it("does not touch comparisons", () => {
    expect(answer('s == "search" || s == "ransom"')).toBe(1);
    expect(answer('s == "ransom" && s != "search"')).toBe(1);
  });
});
