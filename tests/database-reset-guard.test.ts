import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

function testFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? testFiles(path) : /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
  });
}

function callsNamed(node: ts.Node, name?: string): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  function visit(child: ts.Node) {
    if (ts.isCallExpression(child) &&
      (name === undefined || (ts.isIdentifier(child.expression) && child.expression.text === name))) {
      calls.push(child);
    }
    ts.forEachChild(child, visit);
  }
  visit(node);
  return calls;
}

test("every database-resetting test file resets in beforeEach", () => {
  const missingBeforeEach: string[] = [];
  const resettingFiles: string[] = [];

  for (const path of testFiles(join(process.cwd(), "tests"))) {
    const name = relative(process.cwd(), path);
    // Helpers define reusable reset/seed functions rather than owning test lifecycles.
    if (name.startsWith("tests/helpers/")) continue;
    // Smoke tests reset and seed once in beforeAll for their shared real-server fixture.
    if (name === "tests/smoke/routes.smoke.test.ts") continue;

    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const resetsBeforeEach = callsNamed(source, "beforeEach").some((hook) =>
      hook.arguments.some((argument) =>
        (ts.isIdentifier(argument) && argument.text === "resetDatabase") ||
        callsNamed(argument, "resetDatabase").length > 0,
      ),
    );
    const passesResetCallback = callsNamed(source).some((call) =>
      call.arguments.some((argument) => ts.isIdentifier(argument) && argument.text === "resetDatabase"),
    );
    if (callsNamed(source, "resetDatabase").length === 0 && !passesResetCallback) continue;

    resettingFiles.push(name);
    if (!resetsBeforeEach) missingBeforeEach.push(name);
  }

  expect(resettingFiles.length).toBeGreaterThan(0);
  expect(missingBeforeEach).toEqual([]);
});
