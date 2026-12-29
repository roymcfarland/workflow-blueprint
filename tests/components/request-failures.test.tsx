// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { ApiTokensAdmin } from "@/components/admin/api-tokens-admin";
import { InvitationsAdmin } from "@/components/admin/invitations-admin";
import { AppShell } from "@/components/app-shell";
import { DemoButton } from "@/components/auth/demo-button";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { LoginForm } from "@/components/auth/login-form";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { BoardManagement } from "@/components/board-management";
import { BoardTitleActions } from "@/components/board-title-actions";
import { ProfileForm } from "@/components/profile-form";
import { OFFLINE_MESSAGE, SIGNED_OUT_MESSAGE, UNREACHABLE_MESSAGE } from "@/lib/client-fetch";

const mocks = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), setTheme: vi.fn(), showToast: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks, usePathname: () => "/dashboard" }));
vi.mock("@/components/providers/theme-provider", () => ({ useBlueprintTheme: () => mocks }));
vi.mock("@/components/providers/toast-provider", () => ({ useToast: () => mocks }));

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p>Boundary received error</p> : this.props.children; }
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const user = { id: "user-1", name: "Alex Test", email: "alex@example.test", themePreference: "day" as const, timeZone: "UTC" };
const board = { slug: "launch-plan", name: "Launch Plan", iconKey: "briefcase", id: "board-1", description: null, taskCount: 1, completedTaskCount: 0, accentColor: null };
const invitation = { id: "invite-1", email: "guest@example.test", createdAt: "2026-06-24T12:00:00Z", expiresAt: "2026-06-30T12:00:00Z", acceptedAt: null, acceptedBy: null, revokedAt: null, status: "PENDING" as const, invitedBy: user };
const token = { id: "token-1", label: "Ops agent", prefix: "wbp_test", createdAt: "2026-06-24T12:00:00Z", lastUsedAt: null, expiresAt: null, revokedAt: null, scopes: ["TASKS_READ" as const], status: "ACTIVE" as const, createdBy: user };

function fill(label: string, value: string) { fireEvent.change(screen.getByLabelText(label), { target: { value } }); }
function click(name: string | RegExp) { fireEvent.click(screen.getByRole("button", { name })); }
function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status }); }

type Scenario = {
  name: string;
  element: () => ReactNode;
  submit: () => void;
  retained?: string[];
  ready: string | RegExp;
  auth?: boolean;
  signedOutIsSuccess?: boolean;
  prefix?: () => void;
  rollback?: () => void;
  prepareRetry?: () => void;
};
const scenarios: Scenario[] = [
  { name: "login-form", element: () => <LoginForm />, submit: () => { fill("Email", user.email); fill("Password", "password123"); click("Sign in"); }, retained: [user.email, "password123"], ready: "Sign in", auth: true },
  { name: "sign-up-form", element: () => <SignUpForm invitedEmail={user.email} inviteToken="invite-token" expiresAt="2026-12-31T00:00:00Z" />, submit: () => { fill("Name", user.name); fill("Password", "password123"); fill("Confirm password", "password123"); click("Create account"); }, retained: [user.name, "password123"], ready: "Create account", auth: true },
  { name: "forgot-password-form", element: () => <ForgotPasswordForm />, submit: () => { fill("Email", user.email); click("Send reset link"); }, retained: [user.email], ready: "Send reset link", auth: true },
  { name: "reset-password-form", element: () => <ResetPasswordForm token="reset-token" />, submit: () => { fill("New password", "password123"); fill("Confirm password", "password123"); click("Set new password"); }, retained: ["password123"], ready: "Set new password", auth: true },
  { name: "demo-button", element: () => <DemoButton />, submit: () => click(/view live demo/i), ready: /view live demo/i, auth: true },
  { name: "profile-form", element: () => <ProfileForm user={user} />, submit: () => { fill("Name", "Draft name"); click("Save profile"); }, retained: ["Draft name", user.email], ready: "Save profile" },
  { name: "board-management", element: () => <BoardManagement />, submit: () => { click("New Board"); fireEvent.change(screen.getByPlaceholderText("Board name"), { target: { value: "Draft board" } }); click("Create"); }, retained: ["Draft board"], ready: "Create" },
  { name: "board-title-actions edit", element: () => <BoardTitleActions board={board} />, submit: () => { click("Edit Launch Plan"); fireEvent.change(screen.getByPlaceholderText("Board name"), { target: { value: "Draft board" } }); click("Save"); }, retained: ["Draft board"], ready: "Save" },
  { name: "board-title-actions delete", element: () => <BoardTitleActions board={board} />, submit: () => { click("Delete Launch Plan"); click("Delete Board"); }, ready: "Delete Board" },
  { name: "invitations-admin create", element: () => <InvitationsAdmin initialInvitations={[]} />, submit: () => { fill("Email", "draft@example.test"); click("Send invite"); }, retained: ["draft@example.test"], ready: "Send invite" },
  { name: "invitations-admin revoke", element: () => <InvitationsAdmin initialInvitations={[invitation]} />, submit: () => click("Revoke"), ready: "Revoke" },
  { name: "invitations-admin refresh", prepareRetry: () => fill("Email", "retry@example.test"), element: () => <InvitationsAdmin initialInvitations={[]} />, prefix: () => { fetchMock.mockResolvedValueOnce(response({ message: "Invitation created." })); }, submit: () => { fill("Email", "draft@example.test"); click("Send invite"); }, ready: "Send invite" },
  { name: "api-tokens-admin create", element: () => <ApiTokensAdmin initialApiTokens={[]} />, submit: () => { fill("Label", "Draft token"); click(/create token/i); }, retained: ["Draft token"], ready: /create token/i },
  { name: "api-tokens-admin revoke", element: () => <ApiTokensAdmin initialApiTokens={[token]} />, submit: () => click("Revoke"), ready: "Revoke" },
  { name: "api-tokens-admin refresh", prepareRetry: () => fill("Label", "Retry token"), element: () => <ApiTokensAdmin initialApiTokens={[]} />, prefix: () => { fetchMock.mockResolvedValueOnce(response({ token: "wbp_secret" })); }, submit: () => { fill("Label", "Draft token"); click(/create token/i); }, ready: /create token/i },
  { name: "app-shell theme", element: () => <AppShell boards={[]} user={{ ...user, avatarLabel: null, isDemo: false, role: "USER" }}><p>Content</p></AppShell>, submit: () => { click("Account menu"); click("Night"); }, ready: "Night", rollback: () => expect(mocks.setTheme).toHaveBeenLastCalledWith("day") },
  { name: "app-shell logout", signedOutIsSuccess: true, element: () => <AppShell boards={[]} user={{ ...user, avatarLabel: null, isDemo: false, role: "USER" }}><p>Content</p></AppShell>, submit: () => { click("Account menu"); fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" })); }, ready: "Account menu" },
];

for (const scenario of scenarios) {
  describe(scenario.name, () => {
    test.each(["offline", "unreachable", ...(scenario.auth || scenario.signedOutIsSuccess ? [] : ["signed-out"])])("shows %s in the existing form and remains usable", async (kind) => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(kind !== "offline");
      scenario.prefix?.();
      if (kind === "offline" || kind === "unreachable") fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      else fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
      render(scenario.element());
      scenario.submit();
      if (kind === "unreachable") {
        expect(await screen.findByText(UNREACHABLE_MESSAGE)).toBeTruthy();
        expect(screen.queryByText(OFFLINE_MESSAGE)).toBeNull();
      } else {
        expect(await screen.findByText(kind === "offline" ? OFFLINE_MESSAGE : SIGNED_OUT_MESSAGE)).toBeTruthy();
      }
      expect(screen.queryByText("Failed to fetch")).toBeNull();
      for (const value of scenario.retained ?? []) expect(screen.getAllByDisplayValue(value).length).toBeGreaterThan(0);
      scenario.prepareRetry?.();
      await waitFor(() => expect((screen.getByRole("button", { name: scenario.ready }) as HTMLButtonElement).disabled).toBe(false));
      scenario.rollback?.();
      expect(mocks.push).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    if (scenario.auth) test("keeps the auth endpoint's own 401 message", async () => {
      fetchMock.mockResolvedValueOnce(response({ message: "Invalid email or password." }, 401));
      render(scenario.element());
      scenario.submit();
      expect(await screen.findByText("Invalid email or password.")).toBeTruthy();
      expect(screen.queryByText(SIGNED_OUT_MESSAGE)).toBeNull();
      expect(mocks.push).not.toHaveBeenCalled();
    });

    test("rethrows a non-TypeError rejection by identity to the React boundary", async () => {
      const original = new Error("unchanged request failure");
      const caught = vi.fn();
      scenario.prefix?.();
      fetchMock.mockRejectedValueOnce(original);
      render(<Boundary>{scenario.element()}</Boundary>, { onCaughtError: caught });
      scenario.submit();
      expect(await screen.findByText("Boundary received error")).toBeTruthy();
      expect(caught.mock.calls[0][0]).toBe(original);
    });
  });
}


test("logout with an expired session clears every device copy and returns home", async () => {
  vi.useFakeTimers();
  try {
    render(<AppShell boards={[]} user={{ ...user, avatarLabel: null, isDemo: false, role: "USER" }}><p>Content</p></AppShell>);
    localStorage.setItem("wb.note-draft.board-1", JSON.stringify({ draft: "Draft", base: "", owner: user.id }));
    localStorage.setItem("wb.note-draft.board-2", JSON.stringify({ draft: "Other", base: "", owner: user.id }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
    click("Account menu");
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/");
    expect(screen.queryByText(SIGNED_OUT_MESSAGE)).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(localStorage.getItem("wb.note-draft.board-1")).toBeNull();
    expect(localStorage.getItem("wb.note-draft.board-2")).toBeNull();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
