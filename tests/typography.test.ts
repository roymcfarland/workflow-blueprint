import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse, type AtRule, type Node, type Rule } from "postcss";
import { describe, expect, test } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
const controls = /(?<![\w.-])(?:button|input|textarea|select)(?![\w-])/i;

function isCoarseControlRule(rule: Rule) {
  return (
    rule.parent?.type === "atrule" &&
    rule.parent.parent?.type === "root" &&
    rule.parent.name === "media" &&
    rule.parent.params === "(pointer: coarse)" &&
    rule.selector.split(",").map((selector) => selector.trim()).sort().join(",") ===
      "input,select,textarea"
  );
}

function unlayeredControlFonts(source: string) {
  const violations: string[] = [];
  parse(source).walkRules((rule) => {
    if (!controls.test(rule.selector)) return;
    for (let parent: Node | undefined = rule.parent; parent; parent = parent.parent) {
      if (parent.type === "atrule" && (parent as AtRule).name === "layer") return;
    }
    rule.walkDecls(/^(font|font-size|font-weight)$/i, (decl) => {
      if (
        decl.prop === "font-size" &&
        decl.value === "16px" &&
        isCoarseControlRule(rule)
      ) return;
      violations.push(`${rule.selector}: ${decl.prop}: ${decl.value}`);
    });
  });
  return violations;
}

function hasCoarseMinimum(source: string) {
  let found = false;
  parse(source).walkRules((rule) => {
    if (!isCoarseControlRule(rule)) return;
    rule.walkDecls("font-size", (decl) => {
      if (decl.value === "16px") found = true;
    });
  });
  return found;
}

function hasTypeToken(source: string, name: string, size: string, lineHeight: string) {
  let found = false;
  parse(source).walkAtRules("theme", (theme) => {
    const declarations = new Map<string, string>();
    theme.walkDecls((decl) => { declarations.set(decl.prop, decl.value); });
    if (
      declarations.get(`--text-${name}`) === size &&
      declarations.get(`--text-${name}--line-height`) === lineHeight
    ) found = true;
  });
  return found;
}

describe("typography cascade", () => {
  test("form-control font declarations stay layered, except the coarse-pointer minimum", () => {
    expect(unlayeredControlFonts(css)).toEqual([]);
    for (const element of ["button", "input", "textarea", "select"]) {
      for (const declaration of ["font: inherit", "font-weight: 400", "font-size: 14px"]) {
        expect(unlayeredControlFonts(`${element} { ${declaration}; }`)).toHaveLength(1);
      }
    }
    expect(unlayeredControlFonts("@media (min-width: 40rem) { input { font-size: 16px; } }")).toHaveLength(1);
    expect(unlayeredControlFonts("@layer base { input { font: inherit; } }")).toEqual([]);
    expect(unlayeredControlFonts("@media (pointer: coarse) { input, textarea, select { font-weight: 400; } }")).toHaveLength(1);
  });

  test("coarse pointers retain a 16px font size on all editable controls", () => {
    expect(hasCoarseMinimum(css)).toBe(true);
    expect(hasCoarseMinimum("@media (pointer: coarse) { input, textarea, select { font-size: 15px; } }")).toBe(false);
    expect(hasCoarseMinimum("@media (pointer: fine) { input, textarea, select { font-size: 16px; } }")).toBe(false);
    expect(hasCoarseMinimum("@media (pointer: coarse) { input { font-size: 16px; } }")).toBe(false);
    expect(hasCoarseMinimum("@layer base { @media (pointer: coarse) { input, textarea, select { font-size: 16px; } } }")).toBe(false);
  });

  test.each([
    ["subtask", "0.8125rem", "1.125rem"],
    ["2xs", "0.6875rem", "1rem"],
  ])("defines the %s size and line-height token together in the theme", (name, size, lineHeight) => {
    expect(hasTypeToken(css, name, size, lineHeight)).toBe(true);
    expect(hasTypeToken(`@theme { --text-${name}: 1rem; --text-${name}--line-height: ${lineHeight}; }`, name, size, lineHeight)).toBe(false);
    expect(hasTypeToken(`@theme { --text-${name}: ${size}; }`, name, size, lineHeight)).toBe(false);
    expect(hasTypeToken(`:root { --text-${name}: ${size}; --text-${name}--line-height: ${lineHeight}; }`, name, size, lineHeight)).toBe(false);
  });
});

test("task-detail value utilities cannot be defeated by a control font override", () => {
  const component = readFileSync(resolve(process.cwd(), "src/components/board-workspace.tsx"), "utf8");
  const modal = component.slice(component.indexOf("function TaskDetailModal"), component.indexOf("export function BoardWorkspace"));
  for (const name of ["Task status", "Task priority", "Due date", "Task recurrence", "New label text", "New checklist item"]) {
    expect(modal).toMatch(new RegExp(`aria-label="${name}"\\s+className="[^"\\n]*\\bfont-medium\\b`));
  }
  expect(modal).toMatch(/aria-label="Description"\s+className="[^"\n]*font-normal leading-relaxed/);
  const overrides: string[] = [];
  parse(css).walkRules((rule) => {
    if (!controls.test(rule.selector) && !rule.selector.includes("blueprint-control")) return;
    let layer: string | undefined;
    for (let parent: Node | undefined = rule.parent; parent; parent = parent.parent) {
      if (parent.type === "atrule" && (parent as AtRule).name === "layer") layer = (parent as AtRule).params;
    }
    rule.walkDecls(/^(font|font-weight|line-height)$/, (decl) => {
      if (layer !== "base") overrides.push(`${rule.selector}: ${decl.prop}`);
    });
  });
  expect(overrides).toEqual([]);
});
