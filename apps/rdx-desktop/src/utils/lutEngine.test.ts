import { describe, it, expect } from "vitest";
import { BUILTIN_LUT_PRESETS, parseCubeLut, resolveLutData } from "./lutEngine";

describe("lutEngine", () => {
  it("generates all 7 built-in presets at size 17 with valid RGBA alpha", () => {
    expect(BUILTIN_LUT_PRESETS).toHaveLength(7);
    for (const preset of BUILTIN_LUT_PRESETS) {
      const lut = resolveLutData(preset.id);
      expect(lut).not.toBeNull();
      expect(lut!.size).toBe(17);
      expect(lut!.data.length).toBe(17 * 17 * 17 * 4);
      // Verify alpha channel is 255
      for (let i = 3; i < lut!.data.length; i += 4) {
        expect(lut!.data[i]).toBe(255);
      }
    }
  });

  it("parses an identity LUT_3D_SIZE 2 .cube file accurately", () => {
    const cube = [
      'TITLE "Test Identity"',
      "LUT_3D_SIZE 2",
      "0 0 0",
      "1 0 0",
      "0 1 0",
      "1 1 0",
      "0 0 1",
      "1 0 1",
      "0 1 1",
      "1 1 1",
    ].join("\n");

    const parsed = parseCubeLut(cube, "fallback.cube");
    expect(parsed.name).toBe("Test Identity");
    expect(parsed.size).toBe(2);
    expect(parsed.data.length).toBe(2 * 2 * 2 * 4);
    // Check (r=1, g=1, b=0) -> x = 0*2 + 1 = 1, y = 1 => idx = (1*4 + 1)*4 = 20
    expect(Array.from(parsed.data.slice(20, 24))).toEqual([255, 255, 0, 255]);
  });

  it("resamples a 33x33x33 .cube file down to 17x17x17", () => {
    const rows: string[] = ["LUT_3D_SIZE 33"];
    for (let b = 0; b < 33; b++) {
      for (let g = 0; g < 33; g++) {
        for (let r = 0; r < 33; r++) {
          rows.push(`${(r / 32).toFixed(6)} ${(g / 32).toFixed(6)} ${(b / 32).toFixed(6)}`);
        }
      }
    }
    const parsed = parseCubeLut(rows.join("\n"), "Film33.cube");
    expect(parsed.name).toBe("Film33");
    expect(parsed.size).toBe(17);
    expect(parsed.data.length).toBe(17 * 17 * 17 * 4);
    // Top-right corner (1,1,1) -> (x = 16*17+16 = 288, y = 16)
    const last = (16 * 289 + 288) * 4;
    expect(Array.from(parsed.data.slice(last, last + 4))).toEqual([255, 255, 255, 255]);
  });

  it("throws clear errors on 1D LUTs and truncated .cube files", () => {
    expect(() => parseCubeLut("LUT_1D_SIZE 256\n0 0 0\n")).toThrow(/3D LUT/);
    expect(() => parseCubeLut("LUT_3D_SIZE 4\n0 0 0\n1 1 1\n")).toThrow(/RGB-рядків/);
  });
});
