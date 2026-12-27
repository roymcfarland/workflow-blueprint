import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

function discardedTimers(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const sites: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text
        : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      if (name === "setTimeout" || name === "setInterval") {
        let value: ts.Node = node;
        while (ts.isParenthesizedExpression(value.parent) || ts.isAsExpression(value.parent) ||
          ts.isNonNullExpression(value.parent)) value = value.parent;
        if (ts.isExpressionStatement(value.parent) || ts.isVoidExpression(value.parent) ||
          (ts.isBinaryExpression(value.parent) &&
            value.parent.operatorToken.kind === ts.SyntaxKind.CommaToken && value.parent.left === value)) {
          const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
          sites.push(`${path}:${line + 1}:${character + 1} ${name}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return sites;
}

function componentFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? componentFiles(path) : /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
  });
}

test("every component timer retains its handle", () => {
  const discarded = componentFiles(join(process.cwd(), "src/components")).flatMap((path) =>
    discardedTimers(relative(process.cwd(), path), readFileSync(path, "utf8")),
  );
  expect(discarded).toEqual([]);
});

test("timer guard recognizes discarded global and window calls and retained handles", () => {
  expect(discardedTimers("fixture.tsx", `
    setTimeout(callback, 1);
    window.setInterval(callback, 2);
    void (globalThis.setTimeout(callback, 3));
    (setTimeout(callback, 4), work());
    const timer = setTimeout(callback, 5);
    ref.current = window.setTimeout(callback, 6);
    timers.set(key, setTimeout(callback, 7));
    // setTimeout(callback, 8);
    const label = "setInterval(callback, 9)";
  `)).toEqual([
    "fixture.tsx:2:5 setTimeout",
    "fixture.tsx:3:5 setInterval",
    "fixture.tsx:4:11 setTimeout",
    "fixture.tsx:5:6 setTimeout",
  ]);
});
