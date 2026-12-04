import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { SUPABASE_CA_PEM } from "@/lib/supabase-ca";

import { recordMigrationCaDirectory } from "./migration-ca-cleanup";

vi.mock("../../src/lib/load-env", () => ({ loadProjectEnv: vi.fn() }));

const originalArgv = process.argv;
const caDirectories = new Set<string>();
const createdDirectories = new Set<string>();
const createTempDirectory = fs.mkdtempSync;

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(fs, "mkdtempSync").mockImplementation((prefix) => {
    const directory = createTempDirectory(prefix);
    createdDirectories.add(directory);
    return directory;
  });
  for (const key of ["DATABASE_URL", "DIRECT_URL", "POSTGRES_URL_NON_POOLING", "POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_SSL_REJECT_UNAUTHORIZED", "npm_lifecycle_event"]) {
    vi.stubEnv(key, undefined);
  }
  process.argv = ["node", "prisma", "migrate", "deploy"];
});
afterEach(() => {
  process.argv = originalArgv;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const directory of caDirectories) fs.rmSync(directory, { recursive: true, force: true });
  caDirectories.clear();
});

describe("Prisma migration TLS config", () => {
  test("prepares the direct URL for the schema engine", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/runtime");
    vi.stubEnv("POSTGRES_URL_NON_POOLING", "postgresql://other.example/other");
    vi.stubEnv("DIRECT_URL", "postgresql://db.example.supabase.co/migrations?sslaccept=accept_invalid_certs&sslcert=/evil.pem");
    const { default: config } = await import("../../prisma.config");
    const url = new URL(config.datasource!.url!);
    const ca = url.searchParams.get("sslcert")!;
    recordMigrationCaDirectory(url, createdDirectories, caDirectories);
    expect(url.hostname).toBe("db.example.supabase.co");
    expect(url.pathname).toBe("/migrations");
    expect(url.searchParams.get("sslmode")).toBe("require");
    expect(url.searchParams.get("sslaccept")).toBe("strict");
    expect(fs.readFileSync(ca, "utf8")).toBe(SUPABASE_CA_PEM);
  });

  test("keeps local migrate deploy unencrypted", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://127.0.0.1/test?sslmode=require");
    const { default: config } = await import("../../prisma.config");
    expect(config.datasource!.url).toBe("postgresql://127.0.0.1/test");
  });

  test.each([
    ["generate", undefined, undefined],
    ["generate", "postgresql://db.example.supabase.co/db", undefined],
    ["generate", "postgresql://db.example.supabase.co/db", "false"],
    ["postinstall", "postgresql://db.example.supabase.co/db", "false"],
  ])("%s skips CA writes and TLS warnings with URL %s and opt-out %s", async (command, databaseUrl, optOut) => {
    process.argv = ["node", "prisma", command === "postinstall" ? "generate" : command];
    // Exercise postinstall detection independently of the argv generate check.
    if (command === "postinstall") process.argv = ["node", "prisma"];
    vi.stubEnv("npm_lifecycle_event", command === "postinstall" ? "postinstall" : undefined);
    vi.stubEnv("DATABASE_URL", databaseUrl);
    vi.stubEnv("DATABASE_SSL_REJECT_UNAUTHORIZED", optOut);
    const write = vi.spyOn(fs, "writeFileSync");
    const mkdir = vi.spyOn(fs, "mkdtempSync");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { default: config } = await import("../../prisma.config");
    expect(config.datasource!.url).toBe(databaseUrl ?? "postgresql://postgres:postgres@localhost:5432/postgres");
    expect(write).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("retains the destructive dev command guard", async () => {
    process.argv = ["node", "prisma", "migrate", "dev"];
    vi.stubEnv("DATABASE_URL", "postgresql://db.example.supabase.co/db");
    const write = vi.spyOn(fs, "writeFileSync");
    await expect(import("../../prisma.config")).rejects.toThrow("Refusing to run a destructive dev migration command");
    expect(write).not.toHaveBeenCalled();
  });
});
