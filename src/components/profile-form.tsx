"use client";

import { useTimeouts } from "@/lib/use-timeouts";
import { appFetch, isRequestFailure } from "@/lib/client-fetch";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";

import { BlueprintButton } from "@/components/blueprint/button";
import { BlueprintInput } from "@/components/blueprint/input";
import { BlueprintPillToggle } from "@/components/blueprint/pill-toggle";
import { Field } from "@/components/blueprint/field";
import { SaveIndicator, type SaveStatus } from "@/components/blueprint/save-indicator";
import type { ThemePreference } from "@/lib/domain";
import type { ProfileInput } from "@/lib/validators";

const themeOptions = [
  { label: "Day", value: "day" },
  { label: "Night", value: "night" },
  { label: "Device", value: "system" },
] as const;

type ProfileFormProps = {
  user: {
    email: string;
    name: string;
    themePreference: ThemePreference;
    timeZone: string | null;
  };
};

export function ProfileForm({ user }: ProfileFormProps) {
  const router = useRouter();
  const { schedule } = useTimeouts<"profile">();
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(user.themePreference);
  const [isPending, startTransition] = useTransition();
  const {
    formState: { errors },
    handleSubmit,
    register,
    setValue,
    control,
  } = useForm<ProfileInput>({
    defaultValues: {
      name: user.name,
      email: user.email,
      themePreference: user.themePreference,
      timeZone: user.timeZone ?? "UTC",
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  // This select always has a string value; null is only supported by the profile API.
  const selectedTimeZone = useWatch({ control, name: "timeZone" }) as string;
  const timeZones = Array.from(new Set([
    "UTC",
    ...Intl.supportedValuesOf("timeZone"),
    user.timeZone ?? selectedTimeZone,
    selectedTimeZone,
  ])).sort();

  useEffect(() => {
    if (user.timeZone !== null) return;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    queueMicrotask(() => {
      setValue("timeZone", timeZone);
    });
  }, [user.timeZone, setValue]);

  const onSubmit = handleSubmit((values) => {
    setSaveStatus("saving");
    setSaveMessage(null);

    startTransition(async () => {
      let response: Response;
      try {
        response = await appFetch("/api/profile", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(values),
        });
      } catch (error) {
        if (!isRequestFailure(error)) throw error;
        setSaveStatus("error");
        setSaveMessage(error.message);
        return;
      }
      const body = (await response.json()) as { message?: string };

      if (!response.ok) {
        setSaveStatus("error");
        setSaveMessage(body.message ?? "Unable to save profile.");
        return;
      }

      setValue("currentPassword", "");
      setValue("newPassword", "");
      setValue("confirmPassword", "");
      setSaveStatus("saved");
      setSaveMessage(null);
      router.refresh();
      schedule("profile", () => setSaveStatus("idle"), 1800);
    });
  });

  return (
    <form className="space-y-7" onSubmit={onSubmit}>
      <div className="auto-fit-grid gap-4 [--auto-fit-min:16rem]">
        <Field error={errors.name?.message} htmlFor="profile-name" label="Name">
          <BlueprintInput id="profile-name" autoComplete="name" {...register("name")} />
        </Field>

        <Field error={errors.email?.message} htmlFor="profile-email" label="Email">
          <BlueprintInput id="profile-email" type="email" autoComplete="email" {...register("email")} />
        </Field>
      </div>

      <Field error={errors.timeZone?.message} htmlFor="profile-timeZone" label="Time zone">
        <select
          id="profile-timeZone"
          value={selectedTimeZone}
          aria-describedby="profile-timeZone-help"
          className="blueprint-control h-8 min-h-7 min-w-0 w-full rounded-md px-2 text-sm outline-none focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
          {...register("timeZone")}
        >
          {timeZones.map((timeZone) => <option key={timeZone} value={timeZone}>{timeZone}</option>)}
        </select>
        <p id="profile-timeZone-help" className="text-sm text-text-muted">Decides which day counts as today on the dashboard.</p>
      </Field>

      <Field label="Theme preference">
        <BlueprintPillToggle
          onChange={(value) => {
            setThemePreference(value);
            setValue("themePreference", value);
          }}
          options={themeOptions}
          value={themePreference}
        />
      </Field>

      <div className="space-y-3">
        <p className="blueprint-eyebrow">Change password</p>
        <div className="auto-fit-grid gap-4 [--auto-fit-min:14rem]">
          <Field error={errors.currentPassword?.message} htmlFor="profile-currentPassword" label="Current password">
            <BlueprintInput
              id="profile-currentPassword"
              type="password"
              autoComplete="current-password"
              {...register("currentPassword")}
            />
          </Field>

          <Field error={errors.newPassword?.message} htmlFor="profile-newPassword" label="New password">
            <BlueprintInput
              id="profile-newPassword"
              type="password"
              autoComplete="new-password"
              {...register("newPassword")}
            />
          </Field>

          <Field error={errors.confirmPassword?.message} htmlFor="profile-confirmPassword" label="Confirm password">
            <BlueprintInput
              id="profile-confirmPassword"
              type="password"
              autoComplete="new-password"
              {...register("confirmPassword")}
            />
          </Field>
        </div>
      </div>

      <div className="blueprint-panel-muted rounded-lg p-4 text-sm">
        <p className="font-semibold text-text-primary">Account settings</p>
        <p>
          Profile changes, passwords, and theme preferences are saved to the configured Postgres
          database.
        </p>
      </div>

      <div className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SaveIndicator message={saveMessage} status={saveStatus} />
        <BlueprintButton disabled={isPending} type="submit">
          {isPending ? "Saving…" : "Save profile"}
        </BlueprintButton>
      </div>
    </form>
  );
}
