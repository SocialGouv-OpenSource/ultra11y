import { describe, it, expect } from "vitest";
import { parseColor, contrastRatio, parseInlineStyle, formatRatio, over, toHex } from "../src/color.js";

describe("parseColor", () => {
  it("parses #rgb and #rrggbb hex", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#000000")).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(parseColor("#9a9A9a")).toEqual({ r: 154, g: 154, b: 154, a: 1 });
  });
  it("parses #rgba / #rrggbbaa with alpha", () => {
    expect(parseColor("#00000080")).toEqual({ r: 0, g: 0, b: 0, a: 128 / 255 });
  });
  it("parses rgb()/rgba()", () => {
    expect(parseColor("rgb(255, 255, 255)")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("rgba(0,0,0,0.5)")).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
  });
  it("parses common named colors and transparent", () => {
    expect(parseColor("white")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("Black")).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(parseColor("transparent")?.a).toBe(0);
  });
  it("returns null for unparseable / non-literal values", () => {
    expect(parseColor("var(--brand)")).toBeNull();
    expect(parseColor("currentColor")).toBeNull();
    expect(parseColor("nope")).toBeNull();
  });
});

describe("contrastRatio", () => {
  const W = { r: 255, g: 255, b: 255, a: 1 };
  const B = { r: 0, g: 0, b: 0, a: 1 };
  it("is 21 for black on white and 1 for identical colors", () => {
    expect(contrastRatio(W, B)).toBeCloseTo(21, 1);
    expect(contrastRatio(W, W)).toBeCloseTo(1, 5);
  });
  it("computes ~2.85 for #999 on #fff (a real AA failure)", () => {
    expect(contrastRatio(parseColor("#999")!, W)).toBeCloseTo(2.85, 2);
  });
});

describe("over (source-over compositing)", () => {
  const W = { r: 255, g: 255, b: 255, a: 1 };
  it("leaves an opaque top colour alone and shows what is under a transparent one", () => {
    expect(over({ r: 1, g: 2, b: 3, a: 1 }, W)).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(over({ r: 1, g: 2, b: 3, a: 0 }, W)).toEqual(W);
  });
  it("mixes without rounding the channels", () => {
    const mixed = over({ r: 0, g: 80, b: 160, a: 0.1 }, W);
    expect(mixed.r).toBeCloseTo(229.5, 6);
    expect(mixed.g).toBeCloseTo(237.5, 6);
    expect(mixed.a).toBe(1);
  });
  it("keeps the alpha of two translucent layers, so a stack composites from the top down", () => {
    const half = { r: 0, g: 0, b: 0, a: 0.5 };
    expect(over(half, half).a).toBeCloseTo(0.75, 6);
    expect(over(over(half, half), W).r).toBeCloseTo(over(half, over(half, W)).r, 6);
  });
});

describe("formatRatio", () => {
  it("never rounds a failing ratio up to its threshold", () => {
    expect(formatRatio(4.499)).toBe("4.49");
    expect(formatRatio(2.9999)).toBe("2.99");
    expect(formatRatio(4.5)).toBe("4.50");
  });
});

describe("toHex", () => {
  it("writes the colour a screen shows", () => {
    expect(toHex({ r: 229.5, g: 237.5, b: 10 })).toBe("#e6ee0a");
  });
});

describe("parseInlineStyle", () => {
  it("splits declarations into a lowercased property map, trimming", () => {
    const m = parseInlineStyle("Color:#999; Background-Color: #fff ;font-size:24px");
    expect(m.get("color")).toBe("#999");
    expect(m.get("background-color")).toBe("#fff");
    expect(m.get("font-size")).toBe("24px");
  });
});
