/** STATIC check of the stylesheet text. It does NOT render or measure a layout. */
import { describe, expect, it } from "vitest";
import css from "./global.css?raw";

describe("global.css (static)", () => {
  it("has a small-screen breakpoint", () => {
    expect(css).toMatch(/@media \(max-width: 600px\)/);
  });
  it("keeps touch targets at least 44px tall", () => {
    expect(css).toMatch(/\.btn\s*{[^}]*min-height: 44px/);
  });
  it("respects reduced-motion and safe areas", () => {
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("env(safe-area-inset-bottom)");
  });
  it("shows keyboard focus", () => {
    expect(css).toContain(":focus-visible");
  });
});
