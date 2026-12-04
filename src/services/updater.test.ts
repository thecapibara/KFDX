import { describe, expect, it } from "vitest";
import { compareVersions } from "./updater";

describe("compareVersions", () => {
  it("compares semver-like versions", () => {
    expect(compareVersions("1.5.1", "1.5.0")).toBeGreaterThan(0);
    expect(compareVersions("1.5.0", "1.5.1")).toBeLessThan(0);
    expect(compareVersions("v1.5.1", "1.5.1")).toBe(0);
  });

  it("treats missing segments as zero", () => {
    expect(compareVersions("1.5", "1.5.0")).toBe(0);
    expect(compareVersions("2", "1.9.9")).toBeGreaterThan(0);
  });
});
