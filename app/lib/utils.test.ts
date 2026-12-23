import { describe, it, expect } from "vitest";
import { formatRate } from "./utils";

describe("formatRate", () => {
  it.each([
    [null, "—"],
    [0, "0%"],
    [1 / 300, "<1%"],
    [0.01, "1%"],
    [0.375, "38%"],
    [0.99, "99%"],
    [299 / 300, ">99%"],
    [1, "100%"],
  ])("formats %s as %s", (rate, expected) => {
    expect(formatRate(rate)).toBe(expected);
  });
});
