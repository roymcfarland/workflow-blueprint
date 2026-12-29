// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

import { expectCancelledOnUnmount, trackTimeoutCallbacks } from "../helpers/timer-callbacks";

import { ProfileForm } from "@/components/profile-form";

let fetchMock: ReturnType<typeof vi.fn>;

function renderForm(timeZone: string | null = "UTC") {
  return render(
    <ProfileForm user={{ email: "alex@example.test", name: "Alex Test", themePreference: "day", timeZone }} />,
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
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ProfileForm", () => {
  test.each(["America/Denver", "US/Mountain"])("shows saved zone %s including an unlisted alias", timeZone => {
    renderForm(timeZone);
    const select = screen.getByLabelText("Time zone") as HTMLSelectElement;
    expect(select.value).toBe(timeZone);
    fireEvent.change(select, { target: { value: "UTC" } });
    expect(screen.getByRole("option", { name: timeZone })).toBeDefined();
    expect(screen.getByText("Decides which day counts as today on the dashboard.")).toBeDefined();
  });

  test("shows the browser zone when none is saved and submits the chosen value", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "US/Mountain" } as Intl.ResolvedDateTimeFormatOptions);
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    renderForm(null);
    const select = screen.getByLabelText("Time zone") as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("US/Mountain"));
    fireEvent.change(select, { target: { value: "Pacific/Auckland" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).timeZone).toBe("Pacific/Auckland");
  });

  test("falls back to UTC when the browser has no zone", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "" } as Intl.ResolvedDateTimeFormatOptions);
    renderForm(null);
    await act(async () => {});
    expect((screen.getByLabelText("Time zone") as HTMLSelectElement).value).toBe("UTC");
  });

  test("renders the current name and email", () => {
    renderForm();

    expect(screen.getByDisplayValue("Alex Test")).toBeDefined();
    expect(screen.getByDisplayValue("alex@example.test")).toBeDefined();
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(3);
  });

  test("submits and shows a saved status", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/profile");
    expect(init.method).toBe("PATCH");
    const body = JSON.parse(init.body as string);
    expect(body.name).toBe("Alex Test");
    expect(body.email).toBe("alex@example.test");

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Saved"));
    expect(routerMock.refresh).toHaveBeenCalledTimes(1);
  });

  test("shows an error message and does not refresh on a failed save", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ message: "Current password is incorrect." }, 400));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Current password is incorrect."),
    );
    expect(routerMock.refresh).not.toHaveBeenCalled();
  });

  test("shows the fallback message when a failed save omits a message", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({}, 500));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Unable to save profile."),
    );
    expect(routerMock.refresh).not.toHaveBeenCalled();
  });

  test("selecting a different theme includes it in the submitted payload", async () => {
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Night" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.themePreference).toBe("night");
  });

  test("reverts the saved status back to idle after a delay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockResolvedValueOnce(apiResponse({ ok: true }));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("Saved"));

    await act(() => vi.advanceTimersByTimeAsync(1800));

    expect(screen.queryByRole("status")).toBeNull();
  });
});


test("cancels the profile status callback on unmount", async () => {
  vi.useFakeTimers();
  const callbacks = trackTimeoutCallbacks(1800);
  fetchMock.mockResolvedValue(apiResponse({ ok: true }));
  const { unmount } = renderForm();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByRole("status").textContent).toContain("Saved");
  await expectCancelledOnUnmount(unmount, callbacks);
});

test("a second profile save gets its full duration", async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(() => Promise.resolve(apiResponse({ ok: true })));
  renderForm();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByRole("status").textContent).toContain("Saved");
  await act(() => vi.advanceTimersByTimeAsync(1000));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(routerMock.refresh).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(900));
  expect(screen.getByRole("status").textContent).toContain("Saved");
  await act(() => vi.advanceTimersByTimeAsync(899));
  expect(screen.getByRole("status").textContent).toContain("Saved");
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.queryByRole("status")).toBeNull();
});
