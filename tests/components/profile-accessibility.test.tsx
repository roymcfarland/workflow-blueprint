// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

import { ProfileForm } from "@/components/profile-form";

let fetchMock: ReturnType<typeof vi.fn>;

function renderForm() {
  return render(
    <ProfileForm user={{ email: "alex@example.test", name: "Alex Test", themePreference: "day", timeZone: "UTC" }} />,
  );
}

function apiResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

beforeEach(() => {
  routerMock.push.mockClear();
  routerMock.refresh.mockClear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});


test("labels identify each input and successful saves clear every password field", async () => {
  fetchMock.mockResolvedValue(apiResponse({ ok: true }));
  renderForm();
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Alex Test");
  expect(screen.getByLabelText("Email").getAttribute("type")).toBe("email");
  for (const label of ["Current password", "New password", "Confirm password"]) {
    const input = screen.getByLabelText(label) as HTMLInputElement;
    expect(input.getAttribute("autocomplete")).toBe(label === "Current password" ? "current-password" : "new-password");
    fireEvent.change(input, { target: { value: "temporary-test-password" } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() => expect(routerMock.refresh).toHaveBeenCalledOnce());
  for (const label of ["Current password", "New password", "Confirm password"]) {
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe("");
  }
});

test("profile identity fields declare their autofill purposes", () => {
  renderForm();
  expect(screen.getByLabelText("Name").getAttribute("autocomplete")).toBe("name");
  expect(screen.getByLabelText("Email").getAttribute("autocomplete")).toBe("email");
});
