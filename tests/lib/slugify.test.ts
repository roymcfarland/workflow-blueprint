import { describe, expect, test } from "vitest";

import { slugify } from "@/lib/domain";

describe("slugify", () => {
  test("lowercases and joins words with single dashes", () => {
    expect(slugify("Launch Plan  Q3")).toBe("launch-plan-q3");
  });

  test("replaces ampersands with 'and'", () => {
    expect(slugify("Research & Design")).toBe("research-and-design");
  });

  test("trims a leading separator", () => {
    expect(slugify("  --Kickoff")).toBe("kickoff");
  });

  test("trims a trailing separator", () => {
    expect(slugify("Kickoff!!")).toBe("kickoff");
  });

  test("trims both ends", () => {
    expect(slugify("**Kickoff**")).toBe("kickoff");
  });

  test("returns an empty string when there is nothing to keep", () => {
    expect(slugify("")).toBe("");
    expect(slugify("---")).toBe("");
    expect(slugify("!")).toBe("");
  });

  test("stays fast on long runs of separators", () => {
    const input = `a${"-".repeat(100_000)}b${"-".repeat(100_000)}`;
    const started = Date.now();
    expect(slugify(input)).toBe("a-b");
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
