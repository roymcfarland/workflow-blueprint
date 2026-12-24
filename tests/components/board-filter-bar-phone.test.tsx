// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef, useState } from "react";
import { afterEach, expect, test } from "vitest";
import { BoardFilterBar } from "@/components/board-filter-bar";
import { EMPTY_TASK_FILTER, type TaskFilterCriteria } from "@/lib/task-filter";

afterEach(cleanup);

function show(initial: Partial<TaskFilterCriteria> = {}) {
  function Harness() {
    const [criteria, setCriteria] = useState({ ...EMPTY_TASK_FILTER, ...initial });
    return <BoardFilterBar criteria={criteria} onChange={setCriteria} onClear={() => setCriteria({ ...EMPTY_TASK_FILTER })}
      labels={["Support"]} matchingCount={1} totalCount={3} searchRef={createRef<HTMLInputElement>()} />;
  }
  return render(<Harness />);
}

function disclosure(name = "Filters") {
  const button = screen.getByRole("button", { name });
  const panel = document.getElementById(button.getAttribute("aria-controls")!);
  expect(panel).not.toBeNull();
  return { button, panel: panel! };
}
function expectPanel(panel: HTMLElement, open: boolean) {
  expect(panel.classList.contains("hidden")).toBe(!open);
  expect(panel.classList.contains("grid")).toBe(open);
  expect(panel.classList.contains("sm:contents")).toBe(true);
  expect(panel.classList.contains("grid-cols-2")).toBe(true);
  for (const name of ["Priority", "Due", "Label"]) expect(within(panel).getByLabelText(name)).toBeDefined();
}

test("phone disclosure links its panel, toggles both ways and retains button focus", () => {
  show();
  const { button, panel } = disclosure();
  expect(button.getAttribute("type")).toBe("button");
  expect(button.classList.contains("sm:hidden")).toBe(true);
  expect(button.classList.contains("min-h-7")).toBe(true);
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expectPanel(panel, false);
  button.focus(); fireEvent.click(button);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expectPanel(panel, true);
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expectPanel(panel, false);
  expect(document.activeElement).toBe(button);
});

test.each([
  [{}, 0],
  [{ query: "Launch" }, 0],
  [{ priority: "HIGH" }, 1],
  [{ due: "today" }, 1],
  [{ label: "Support" }, 1],
  [{ priority: "HIGH", due: "today" }, 2],
  [{ priority: "HIGH", due: "today", label: "Support", query: "Launch" }, 3],
] as [Partial<TaskFilterCriteria>, number][])("criteria %j yield %i visible active select criteria and mount collapsed", (criteria, count) => {
  show(criteria);
  const { button, panel } = disclosure(count ? `Filters, ${count} active` : "Filters");
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expectPanel(panel, false);
  if (count) {
    const badge = within(button).getByText(String(count));
    expect(badge.getAttribute("aria-hidden")).toBe("true");
    expect(badge.classList.contains("sr-only")).toBe(false);
    expect(badge.classList.contains("hidden")).toBe(false);
  } else expect(button.textContent?.trim()).toBe("Filters");
});

test.each([false, true])("Clear filters preserves the panel open=%s state and updates the count", (open) => {
  show({ priority: "HIGH", due: "today", label: "Support", query: "Launch" });
  const { button, panel } = disclosure("Filters, 3 active");
  if (open) fireEvent.click(button);
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(disclosure().button).toBe(button);
  expect(button.getAttribute("aria-expanded")).toBe(String(open));
  expectPanel(panel, open);
  for (const name of ["Priority", "Due", "Label", "Search tasks"]) expect((screen.getByLabelText(name) as HTMLInputElement).value).toBe("");
});

test("search keeps its accessible label and placeholder with phone-only hidden label text", () => {
  show();
  const input = screen.getByRole("searchbox", { name: "Search tasks" });
  const label = screen.getByText("Search tasks", { selector: "span" });
  expect(label.classList.contains("sr-only")).toBe(true);
  expect(label.classList.contains("sm:not-sr-only")).toBe(true);
  expect(input.getAttribute("placeholder")).toBe("Search tasks");
  expect(input.classList.contains("min-h-7")).toBe(true);
  expect(input.parentElement!.classList.contains("basis-full")).toBe(false);
  expect(input.parentElement!.classList.contains("flex-1")).toBe(true);
  expect(input.parentElement!.nextElementSibling).toBe(disclosure().button);
});

test("select changes update the visible count while query changes do not", () => {
  show();
  const { button } = disclosure(); fireEvent.click(button);
  fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "HIGH" } });
  disclosure("Filters, 1 active");
  fireEvent.change(screen.getByLabelText("Due"), { target: { value: "today" } });
  disclosure("Filters, 2 active");
  fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Support" } });
  disclosure("Filters, 3 active");
  fireEvent.change(screen.getByLabelText("Search tasks"), { target: { value: "Launch" } });
  disclosure("Filters, 3 active");
  fireEvent.change(screen.getByLabelText("Label"), { target: { value: "" } });
  disclosure("Filters, 2 active");
});

test("a new board mount resets the disclosure even with active criteria", () => {
  const mounted = show();
  fireEvent.click(disclosure().button);
  mounted.unmount();
  show({ priority: "HIGH" });
  const { button, panel } = disclosure("Filters, 1 active");
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expectPanel(panel, false);
});
