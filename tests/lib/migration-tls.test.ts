import fs from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";

import { prepareMigrationUrl } from "@/lib/migration-tls";
import { SUPABASE_CA_PEM } from "@/lib/supabase-ca";

const caDirectories = new Set<string>();
function migrationUrl(input: string, env: Record<string, string | undefined> = {}) {
  const url = new URL(prepareMigrationUrl(input, env));
  const ca = url.searchParams.get("sslcert");
  if (ca) caDirectories.add(dirname(ca));
  return url;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => {
  for (const directory of caDirectories) fs.rmSync(directory, { recursive: true, force: true });
});

describe("migration TLS policy", () => {
  test.each([
    "postgresql://localhost/db",
    "postgresql://127.0.0.1/db",
    "postgresql://[::1]/db",
    "postgresql:///db",
    "postgresql:///db?host=/tmp",
    "postgresql://remote.example/db?host=::1",
  ])("keeps local and socket migrations unencrypted: %s", (input) => {
    const write = vi.spyOn(fs, "writeFileSync");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const url = migrationUrl(`${input}${input.includes("?") ? "&" : "?"}sslmode=require&sslcert=/evil.pem`, {
      DATABASE_SSL_REJECT_UNAUTHORIZED: "false",
    });
    expect(url.searchParams.has("sslmode")).toBe(false);
    expect(url.searchParams.has("sslaccept")).toBe(false);
    expect(url.searchParams.has("sslcert")).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test.each([
    "db.example.supabase.co",
    "aws-0-us-east-1.pooler.supabase.com",
    "DB.EXAMPLE.SUPABASE.CO",
    "AWS-0-US-EAST-1.POOLER.SUPABASE.COM",
  ])("requires strict verification and the bundled CA for %s", (host) => {
    const url = migrationUrl(`postgresql://${host}/db`);
    expect(url.searchParams.get("sslmode")).toBe("require");
    expect(url.searchParams.get("sslaccept")).toBe("strict");
    const ca = url.searchParams.get("sslcert")!;
    expect(isAbsolute(ca)).toBe(true);
    expect(fs.readFileSync(ca, "utf8")).toBe(SUPABASE_CA_PEM);
    expect(fs.statSync(ca).mode & 0o777).toBe(0o644);
    expect(fs.statSync(dirname(ca)).mode & 0o777).toBe(0o700);
  });

  test.each([
    "db.example.com", "192.0.2.1", "evilsupabase.co", "evilsupabase.com",
    "supabase.co.evil.com", "db.supabase.com.evil.com", "supabase.co", "supabase.com",
    "localhost.evil.com",
  ])("uses strict verification and system roots for remote host %s", (host) => {
    const write = vi.spyOn(fs, "writeFileSync");
    const url = migrationUrl(`postgresql://${host}/db`);
    expect([...url.searchParams]).toEqual([["sslmode", "require"], ["sslaccept", "strict"]]);
    expect(write).not.toHaveBeenCalled();
  });

  test.each(["", "true", "FALSE", "0"])("does not opt out for %s", (value) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const url = migrationUrl("postgresql://db.example.supabase.co/db", {
      DATABASE_SSL_REJECT_UNAUTHORIZED: value,
    });
    expect(url.searchParams.get("sslaccept")).toBe("strict");
    expect(url.searchParams.has("sslcert")).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  test.each(["db.example.supabase.co", "db.example.com"])("warns once and encrypts the explicit opt-out for %s", (host) => {
    vi.stubEnv("DATABASE_SSL_REJECT_UNAUTHORIZED", "false");
    const write = vi.spyOn(fs, "writeFileSync");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const url = new URL(prepareMigrationUrl(`postgresql://secret-user:secret-password@${host}/db?sslcert=/evil.pem`));
    expect([...url.searchParams]).toEqual([["sslmode", "require"], ["sslaccept", "accept_invalid_certs"]]);
    expect(write).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Postgres TLS certificate verification is disabled by an explicit opt-out.",
    );
  });

  test("writes the single-source CA only when missing or different", () => {
    const ca = migrationUrl("postgresql://db.example.supabase.co/db").searchParams.get("sslcert")!;
    const write = vi.spyOn(fs, "writeFileSync");
    migrationUrl("postgresql://db.example.supabase.co/db");
    expect(write).not.toHaveBeenCalled();
    fs.writeFileSync(ca, "wrong CA");
    write.mockClear();
    migrationUrl("postgresql://db.example.supabase.co/db");
    expect(write).toHaveBeenCalledExactlyOnceWith(ca, SUPABASE_CA_PEM, { mode: 0o644 });
    expect(fs.readFileSync(ca, "utf8")).toBe(SUPABASE_CA_PEM);
    fs.unlinkSync(ca);
    write.mockClear();
    migrationUrl("postgresql://db.example.supabase.co/db");
    expect(write).toHaveBeenCalledExactlyOnceWith(ca, SUPABASE_CA_PEM, { mode: 0o644 });
  });
});

describe("migration URL overrides", () => {
  test.each([
    ["localhost", "host=first.example.com&host=db.example.supabase.co", "supabase"],
    ["db.example.supabase.co", "host=first.example.com&host=localhost", "local"],
    ["localhost", "host=db.example.supabase.co&host=", "local"],
    ["db.example.supabase.co", "host=localhost&host=", "supabase"],
    ["localhost", "host=localhost&host=DB.EXAMPLE.SUPABASE.CO", "supabase"],
    ["localhost", "host=db.example.supabase.co&host=db.example.com", "remote"],
    ["localhost", "host=%64b.example.supabase.co", "supabase"],
  ])("follows the final effective host for %s?%s", (host, query, policy) => {
    const url = migrationUrl(`postgresql://${host}/db?${query}`);
    expect(url.searchParams.get("sslmode")).toBe(policy === "local" ? null : "require");
    expect(url.searchParams.get("sslaccept")).toBe(policy === "local" ? null : "strict");
    expect(url.searchParams.has("sslcert")).toBe(policy === "supabase");
    expect(url.searchParams.getAll("host")).toEqual(new URLSearchParams(query).getAll("host"));
  });

  test.each(["localhost", "db.example.supabase.co", "db.example.com"])("replaces every input TLS directive for %s", (host) => {
    const query = "sslmode=disable&sslmode=require&ssl=false&sslcert=/evil.pem&sslkey=/evil.key&sslrootcert=/evil-root.pem&sslaccept=accept_invalid_certs&sslaccept=accept_invalid_certs&sslidentity=/evil.p12&sslpassword=secret&sslnegotiation=direct&uselibpqcompat=true";
    const url = migrationUrl(`postgresql://test-user:test-password@${host}:5433/test-db?${query}&application_name=migration-test&connect_timeout=5`);
    for (const key of ["ssl", "sslkey", "sslrootcert", "sslidentity", "sslpassword", "sslnegotiation", "uselibpqcompat"]) {
      expect(url.searchParams.has(key)).toBe(false);
    }
    expect(url.searchParams.getAll("sslmode")).toEqual(host === "localhost" ? [] : ["require"]);
    expect(url.searchParams.getAll("sslaccept")).toEqual(host === "localhost" ? [] : ["strict"]);
    expect(url.searchParams.has("sslcert")).toBe(host.endsWith(".supabase.co"));
    expect(url.searchParams.get("sslcert")).not.toBe("/evil.pem");
    expect(url.username).toBe("test-user");
    expect(url.password).toBe("test-password");
    expect(url.port).toBe("5433");
    expect(url.pathname).toBe("/test-db");
    expect(url.searchParams.get("application_name")).toBe("migration-test");
    expect(url.searchParams.get("connect_timeout")).toBe("5");
  });
});
