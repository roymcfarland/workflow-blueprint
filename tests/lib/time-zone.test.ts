import { describe, expect, test } from "vitest";
import { isValidTimeZone, startOfDayInTimeZone } from "@/lib/time-zone";
import { profileSchema, timeZoneSchema } from "@/lib/validators";

describe("time zone calendar days", () => {
  test.each([
    ["2026-12-29T04:30:00Z", "UTC", "2026-12-29"],
    ["2026-12-29T04:30:00Z", null, "2026-12-29"],
    ["2026-12-29T06:59:59Z", "America/Denver", "2026-12-28"],
    ["2026-12-29T07:00:00Z", "America/Denver", "2026-12-29"],
    ["2026-12-29T20:00:00Z", "Pacific/Auckland", "2026-12-30"],
    ["2026-03-08T06:59:59Z", "America/Denver", "2026-03-07"],
    ["2026-03-08T09:00:00Z", "America/Denver", "2026-03-08"],
    ["2026-11-01T08:30:00Z", "America/Denver", "2026-11-01"],
    ["2026-12-29T04:30:00Z", "Invalid/Zone", "2026-12-29"],
  ])("%s in %s is %s on a UTC-midnight basis", (instant, zone, day) => {
    expect(startOfDayInTimeZone(new Date(instant), zone).toISOString()).toBe(`${day}T00:00:00.000Z`);
  });

  test("the pinned runtime supports zone validation and enumeration", () => {
    expect(isValidTimeZone("America/Denver")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("US/Mountain")).toBe(true);
    expect(isValidTimeZone("Invalid/Zone")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(Intl.supportedValuesOf("timeZone")).toContain("America/Denver");
  });
});

const profile = { name: "Alex Test", email: "alex@example.test", themePreference: "day" };

describe("time zone validation", () => {
  test.each(["UTC", "America/Denver", "Pacific/Auckland", "US/Mountain"])("accepts %s", timeZone => {
    expect(profileSchema.parse({ ...profile, timeZone }).timeZone).toBe(timeZone);
    expect(timeZoneSchema.parse({ timeZone })).toEqual({ timeZone });
  });
  test.each(["", "Not/AZone", "a".repeat(65), 123, undefined, null])("rejects detection zone %s", timeZone => {
    expect(timeZoneSchema.safeParse({ timeZone }).success).toBe(false);
  });
  test.each(["", "Not/AZone", "a".repeat(65), 123])("rejects profile zone %s", timeZone => {
    expect(profileSchema.safeParse({ ...profile, timeZone }).success).toBe(false);
  });
  test("allows clearing or omitting the profile setting", () => {
    expect(profileSchema.parse({ ...profile, timeZone: null }).timeZone).toBeNull();
    expect(profileSchema.parse(profile)).not.toHaveProperty("timeZone");
  });
});
